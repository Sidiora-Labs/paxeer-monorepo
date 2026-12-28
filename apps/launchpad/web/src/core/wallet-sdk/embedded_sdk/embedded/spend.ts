import { SpendRefusal, spendRefusal } from '@/core/wallet-sdk/spend-refusal';
import { decodeFunctionData, parseAbi, type Hex } from 'viem';
import { PaxeerWalletError, type Challenge, type Confirmation, type SigningSession, type TxRequest, type TypedDataPayload } from './sdk/types';
import type { PaxeerWallet } from './sdk';

type Payment = TxRequest | TypedDataPayload;
type Details = { limit_usd: string; free_today_usd: string; amount_usd: string; confirm: string };
export const dollars = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 2 });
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
  'function swapTokenForToken(address,address,uint256,uint256,uint256)',
  'struct PermitParams { uint256 value; uint256 deadline; uint8 v; bytes32 r; bytes32 s; }',
  'function swapTokenForTokenWithPermit(address,address,uint256,uint256,uint256,PermitParams)',
  'function multicall(bytes[])',
  'function transfer(address,uint256)',
  'function approve(address,uint256)',
]);

function describe(data: Hex, nested = false): { deadline?: number; receiver?: string; approval?: boolean } {
  try {
    const call = decodeFunctionData({ abi, data });
    switch (call.functionName) {
      case 'multicall': return nested ? {} : describe(call.args[0][1], true);
      case 'buy': return { deadline: Number(call.args[3]) * 1000 };
      case 'swapTokenForTokenWithPermit': return { deadline: Math.min(Number(call.args[4]), Number(call.args[5].deadline)) * 1000 };
      case 'swapTokenForToken': return { deadline: Number(call.args[4]) * 1000 };
      case 'approve': return { approval: true, receiver: call.args[0] };
      case 'transfer': return { receiver: call.args[0] };
    }
  } catch { return {}; }
}

export type SpendPrompt = {
  message: string;
  amount?: number;
  maximum?: number;
  receiver?: string;
  approval?: boolean;
  deadline?: number;
  request?: () => Promise<Challenge>;
  confirm?: (confirmation: Confirmation) => Promise<void>;
  cancel: () => void;
  owner: object;
};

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
export function confirmingPayment() { return !!active?.confirm; }

export async function withSpendLimits<T>(
  wallet: PaxeerWallet, owner: object, binding: SigningSession, payment: Payment,
  send: (confirmation?: Confirmation) => Promise<T>,
): Promise<T> {
  const surface = present;
  const paid = (value: T) => {
    for (const update of refresh) update();
    return value;
  };
  let error: PaxeerWalletError;
  try { return paid(await send()); }
  catch (caught) {
    if (!(caught instanceof PaxeerWalletError)) throw caught;
    error = caught;
  }
  const limit = paymentLimit(error);
  let message: string;
  if (error.code === 'spend_price_unavailable') message = 'We can’t read the price of SID right now. Try again in a minute.';
  else if (error.code === 'spend_unreadable') message = 'We couldn’t read this payment safely. It was not signed.';
  else if (limit) message = limit.message;
  else throw error;

  // Preserve the original SDK refusal when there is no UI to present richer copy.
  if (!present && !limit && (error.detail === undefined || (error.detail as { message?: string })?.message)) throw error;
  const refusal = new SpendRefusal(message);
  if (!present || surface !== present || active) throw refusal;
  try { binding.assertCurrent(); } catch { throw refusal; }
  const typed = 'primaryType' in payment;
  const info = typed ? {
    receiver: String(payment.message.spender ?? payment.domain.verifyingContract ?? ''),
    deadline: payment.primaryType === 'Permit' ? Number(payment.message.deadline) * 1000 : undefined,
  }
    : { receiver: payment.to, ...(payment.data ? describe(payment.data) : {}) };
  return new Promise<T>((resolve, reject) => {
    let submitting = false;
    function close() {
      if (active === prompt) {
        active = undefined;
        present?.();
      }
    }
    const prompt: SpendPrompt = {
      ...info, owner, message, amount: limit?.amount, maximum: limit?.maximum,
      cancel() {
        close();
        if (!submitting) reject(refusal);
      },
    };
    if (limit?.email) {
      prompt.request = () => {
        if (active !== prompt || (prompt.deadline && Date.now() >= prompt.deadline)) throw refusal;
        return wallet.requestCode(payment, binding);
      };
      prompt.confirm = async confirmation => {
        if (submitting || active !== prompt) return;
        try { binding.assertCurrent(); } catch { prompt.cancel(); return; }
        if (prompt.deadline && Date.now() >= prompt.deadline) throw new SpendRefusal(expiredPrice);
        submitting = true;
        try {
          resolve(paid(await send(confirmation)));
          close();
        } catch (caught) {
          submitting = false;
          if (caught instanceof PaxeerWalletError && caught.code.startsWith('confirmation_')) {
            if (active !== prompt) reject(refusal);
            throw caught;
          }
          close();
          // Never attach a transport error containing request data to a report.
          reject(spendRefusal(caught)
            ? caught : new Error('Your payment may have gone through. Check your balance before trying again.'));
        }
      };
    } else reject(refusal);
    active = prompt;
    present?.(prompt);
  });
}
