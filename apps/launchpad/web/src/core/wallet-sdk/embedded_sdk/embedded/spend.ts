import { SpendRefusal, spendRefusal } from '@/core/wallet-sdk/spend-refusal';
import { decodeFunctionData, maxUint256, parseAbi, type Hex, type WalletClient } from 'viem';
import { PaxeerWalletError, type Challenge, type Confirmation, type SigningSession, type TxRequest, type TypedDataPayload } from './sdk/types';
import type { PaxeerWallet } from './sdk';

type Payment = TxRequest | TypedDataPayload;
type Details = { limit_usd: string; free_today_usd: string; amount_usd: string; confirm: string };
export const dollars = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 2 });
export const paymentDollars = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 12 });
export const expiredPrice = 'This price expired. Start again with a new price.';

export function limitCopy(daily: boolean, limit: number, remaining: number) {
  const free = dollars(remaining);
  return daily
    ? `Your limit is ${dollars(limit)} dollars in 24 hours. ${free} dollars are free now.`
    : `One payment can be up to ${dollars(limit)} dollars. You can still use ${free} dollars today.`;
}

export function paymentLimit(error: unknown) {
  if (!(error instanceof PaxeerWalletError)) return;
  const details = error.detail as Details;
  const limit = Number(details?.limit_usd);
  const free = Number(details?.free_today_usd);
  const amount = Number(details?.amount_usd);
  const daily = error.code === 'spend_daily_limit';
  if ((!daily && error.code !== 'spend_tx_limit') ||
      ![limit, free, amount].every(value => Number.isFinite(value) && value >= 0)) return;
  return { message: limitCopy(daily, limit, free), amount, maximum: daily ? free : Math.min(limit, free),
    email: details.confirm === 'email' };
}

const abi = parseAbi([
  'function buy(address,uint256,uint256,uint256)',
  'function sell(address,uint256,uint256,uint256)',
  'function swapTokenForToken(address,address,uint256,uint256,uint256)',
  'struct PermitParams { uint256 value; uint256 deadline; uint8 v; bytes32 r; bytes32 s; }',
  'function sellWithPermit(address,uint256,uint256,uint256,PermitParams)',
  'function swapTokenForTokenWithPermit(address,address,uint256,uint256,uint256,PermitParams)',
  'function multicall(bytes[])',
  'function transfer(address,uint256)',
  'function approve(address,uint256)',
]);

function describe(data: Hex, nested = false): { deadline?: number; receiver?: string; approval?: boolean; unlimited?: boolean } {
  try {
    const call = decodeFunctionData({ abi, data });
    switch (call.functionName) {
      case 'multicall': return nested ? {} : describe(call.args[0][1], true);
      case 'buy':
      case 'sell': return { deadline: Number(call.args[3]) * 1000 };
      case 'sellWithPermit': return { deadline: Math.min(Number(call.args[3]), Number(call.args[4].deadline)) * 1000 };
      case 'swapTokenForTokenWithPermit': return { deadline: Math.min(Number(call.args[4]), Number(call.args[5].deadline)) * 1000 };
      case 'swapTokenForToken': return { deadline: Number(call.args[4]) * 1000 };
      case 'approve': return { approval: true, receiver: call.args[0], unlimited: call.args[1] === maxUint256 };
      case 'transfer': return { receiver: call.args[0] };
    }
  } catch { return {}; }
}

export type SpendReview = Readonly<{ amount: number; signal: AbortSignal }>;

// A private method fails closed if the connector changes before dispatch. Never
// add review metadata to signed data, the gateway body or an extension request.
export function reviewedRequest<T>(wallet: WalletClient, review: SpendReview,
  method: 'eth_sendTransaction' | 'eth_signTransaction' | 'eth_signTypedData_v4' | 'wallet_sendCalls', params: unknown[]) {
  return wallet.request<{ Parameters: unknown[]; ReturnType: T }>({
    method: 'paxeer_reviewPayment', params: [review, method, params],
  }, { retryCount: 0 });
}

export type SpendPrompt = {
  id: number;
  unlimited?: boolean;
  review?: SpendReview;
  pay?: () => Promise<void>;
  message: string;
  amount?: number;
  maximum?: number;
  receiver?: string;
  approval?: boolean;
  deadline?: number;
  request?: () => Promise<Challenge | undefined>;
  confirm?: (confirmation: Confirmation) => Promise<void>;
  cancel: () => void;
  owner: object;
};

let nextPrompt = 0;
let active: SpendPrompt | undefined;
let present: ((prompt?: SpendPrompt) => void) | undefined;
const refresh = new Set<() => void>();
export function onPayment(listener: () => void) {
  refresh.add(listener);
  return () => { refresh.delete(listener); };
}
export function showPayments(listener: typeof present) {
  present = listener;
  return () => {
    active?.cancel();
    present = undefined;
  };
}
export function cancelPayment(owner?: object) {
  if (!owner || owner === active?.owner) active?.cancel();
}

export async function withSpendLimits<T>(
  wallet: PaxeerWallet, owner: object, binding: SigningSession, payment: Payment,
  send: (confirmation?: Confirmation) => Promise<T>,
  review?: SpendReview,
): Promise<T> {
  const surface = present;
  const paid = (value: T) => {
    for (const update of refresh) update();
    return value;
  };
  const typed = 'primaryType' in payment;
  const info = typed ? {
    receiver: String(payment.message.spender ?? payment.domain.verifyingContract ?? ''),
    approval: payment.primaryType === 'Permit',
    unlimited: String(payment.message.value) === String(maxUint256),
    deadline: payment.primaryType === 'Permit' ? Number(payment.message.deadline) * 1000 : undefined,
  } : { receiver: payment.to, ...(payment.data ? describe(payment.data) : {}) };

  let limit: ReturnType<typeof paymentLimit>;
  let message = '';
  if (!review) {
    try { return paid(await send()); }
    catch (error) {
      if (!(error instanceof PaxeerWalletError)) throw error;
      limit = paymentLimit(error);
      if (error.code === 'spend_price_unavailable') message = 'We can’t read the price of SID right now. Try again in a minute.';
      else if (error.code === 'spend_unreadable') message = 'We couldn’t read this payment safely. It was not signed.';
      else if (limit) message = limit.message;
      else throw error;
      if (!present && !limit && (error.detail === undefined || (error.detail as { message?: string })?.message)) throw error;
    }
  }
  const refusal = new SpendRefusal(message || 'Payment cancelled.');
  if (!surface || surface !== present || active || review?.signal.aborted) throw refusal;
  try { binding.assertCurrent(); } catch { throw refusal; }
  return new Promise<T>((resolve, reject) => {
    let submitting = false;
    let mayPay = !!info.approval;
    let codeExpiresAt = 0;
    let codeError = '';
    function close() {
      review?.signal.removeEventListener('abort', prompt.cancel);
      binding.batch?.signal.removeEventListener('abort', prompt.cancel);
      if (active === prompt) {
        active = undefined;
        present?.();
      }
    }
    function check() {
      if (active !== prompt || review?.signal.aborted) throw refusal;
      try { binding.assertCurrent(); } catch { prompt.cancel(); throw refusal; }
      if (prompt.deadline && Date.now() >= prompt.deadline) throw new SpendRefusal(expiredPrice);
    }
    const prompt: SpendPrompt = {
      ...info, id: ++nextPrompt, review, owner, message,
      amount: review && (!info.approval || !info.unlimited) ? review.amount : limit?.amount, maximum: limit?.maximum,
      cancel() {
        close();
        if (submitting) return;
        // The initial limit describes why we asked for a code. Once approval
        // has settled, explain why the action itself wasn't signed.
        if (binding.batch && !info.approval && prompt.confirm) {
          const now = Date.now();
          const reason = prompt.deadline && now >= prompt.deadline ? 'This price expired.'
            : codeExpiresAt && now >= codeExpiresAt ? 'That code expired.'
            : codeError || 'Payment cancelled.';
          reject(new SpendRefusal(reason));
        } else reject(refusal);
      },
    };
    if (review) {
      prompt.pay = async () => {
        if (submitting || !mayPay) return;
        check();
        submitting = true;
        binding.batch?.waitingForUser(false);
        close();
        // This explicit press authorizes exactly one ordinary attempt. A new
        // refusal gets its own prompt, without inheriting the e-mail press.
        resolve(withSpendLimits(wallet, owner, binding, payment, send));
      };
    }
    if (limit?.email || (review && !info.approval)) {
      prompt.request = async () => {
        check();
        if (review) {
          const limits = await wallet.spendLimits();
          check();
          const perTx = Number(limits?.per_tx_usd);
          const free = Number(limits?.free_today_usd);
          const daily = Number(limits?.daily_usd);
          if (limits?.applies === false) { mayPay = true; return; }
          if (limits?.applies !== true ||
              ![limits.per_tx_usd, limits.free_today_usd, limits.daily_usd].every(value =>
                typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value))))
            throw new Error('Invalid spending limits');
          prompt.maximum = Math.min(perTx, free);
          if (review.amount <= prompt.maximum) { mayPay = true; return; }
          prompt.message = limitCopy(free < perTx, free < perTx ? daily : perTx, free);
          if (limits.confirm !== 'email') throw new Error('Confirmation unavailable');
        }
        let challenge: Challenge;
        try {
          challenge = await wallet.requestCode(payment, binding);
        } catch (error) {
          if (!review || !(error instanceof PaxeerWalletError) ||
              !['confirmation_not_required', 'confirmation_not_needed'].includes(error.code)) throw error;
          check();
          mayPay = true;
          return;
        }
        check();
        if (!challenge?.id || !challenge.sent_to || !Number.isFinite(Date.parse(challenge.expires_at)))
          throw new Error('Invalid challenge');
        codeExpiresAt = Date.parse(challenge.expires_at);
        codeError = '';
        return challenge;
      };
      prompt.confirm = async confirmation => {
        if (submitting || active !== prompt) return;
        check();
        submitting = true;
        binding.batch?.waitingForUser(false);
        try {
          resolve(paid(await send(confirmation)));
          close();
        } catch (caught) {
          submitting = false;
          if (caught instanceof PaxeerWalletError && caught.code.startsWith('confirmation_')) {
            if (caught.code === 'confirmation_wrong') codeError = 'That code didn’t match.';
            if (caught.code === 'confirmation_expired') codeError = 'That code expired.';
            if (active !== prompt) reject(refusal);
            else binding.batch?.waitingForUser(true);
            throw caught;
          }
          close();
          // Never attach a transport error containing request data to a report.
          reject(spendRefusal(caught)
            ? caught : new Error('Your payment may have gone through. Check your balance before trying again.'));
        }
      };
    } else if (!review) reject(refusal);
    active = prompt;
    if (prompt.pay || prompt.confirm) binding.batch?.waitingForUser(true);
    binding.batch?.signal.addEventListener('abort', prompt.cancel);
    review?.signal.addEventListener('abort', prompt.cancel);
    surface(prompt);
  });
}
