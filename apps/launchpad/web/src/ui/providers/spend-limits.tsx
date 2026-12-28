'use client';

import { formatUnits, parseUnits } from 'viem';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ModalDialog } from '@/core/app-foundation/modal-dialog';
import { Button } from '@/ui/primitives/button';
import { FormField } from '@/ui/primitives/controls';
import { PaxeerWalletError, type Challenge, type SpendLimits } from '@/core/wallet-sdk/embedded_sdk/embedded/sdk/types';
import type { PaxeerWallet } from '@/core/wallet-sdk/embedded_sdk/embedded/sdk';
import {
  cancelPayment, dollars, paymentDollars, expiredPrice, limitCopy, onPayment, showPayments, type SpendPrompt, type SpendReview,
} from '@/core/wallet-sdk/embedded_sdk/embedded/spend';

type Field = { review?: SpendReview; opener?: HTMLElement; set: (amount: string) => void; price: number; decimals: number };
type Source = {
  wallet?: PaxeerWallet | null;
  field: { current?: Field };
  lifetime: { current: AbortController };
  limits?: SpendLimits;
  refresh: () => void;
  reviewing: boolean;
};
const SourceContext = createContext<Source | null>(null);
export const useSpendReview = () => !!useContext(SourceContext)?.reviewing;

export function SpendProvider({ wallet, children, scope }: { scope?: string; wallet?: PaxeerWallet | null; children: ReactNode }) {
  const [result, setResult] = useState<{ scope?: string; limits: SpendLimits }>();
  const limits = wallet && result?.scope === scope ? result?.limits : undefined;
  const [review, setReview] = useState<{ prompt: SpendPrompt; field?: Field }>();
  const field = useRef<Field | undefined>(undefined);
  const lifetime = useRef(new AbortController());
  const latestRead = useRef<symbol | null>(null);
  const refresh = useCallback(() => {
    if (!wallet) return;
    const id = Symbol();
    latestRead.current = id;
    void wallet.spendLimits().then(result => {
      if (id === latestRead.current) setResult(result?.applies ? { scope, limits: result } : undefined);
    }, () => { if (id === latestRead.current) setResult(undefined); });
  }, [wallet, scope]);

  useEffect(() => {
    let opener: HTMLElement | undefined;
    const stop = showPayments(prompt => {
      if (prompt) opener = field.current?.opener;
      setReview(prompt ? { prompt, field: field.current } : undefined);
      if (!prompt && opener) {
        const target = opener;
        requestAnimationFrame(() => { if (target.isConnected && document.activeElement === document.body) target.focus(); });
      }
    });
    const leave = () => {
      lifetime.current.abort();
      lifetime.current = new AbortController();
      cancelPayment();
    };
    window.addEventListener('pagehide', leave);
    window.addEventListener('popstate', leave);
    const unsubscribe = onPayment(refresh);
    return () => {
      field.current = undefined;
      latestRead.current = null;
      leave();
      stop();
      unsubscribe();
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('popstate', leave);
    };
  }, [refresh]);
  return <SourceContext.Provider value={{ wallet, field, lifetime, limits, refresh, reviewing: !!review }}>
    {children}
    {review && <PaymentDialog key={review.prompt.id} {...review} perTx={Number(limits?.per_tx_usd)} />}
  </SourceContext.Provider>;
}

// Bind the adjustment to the initiating panel only, even with multiple trade forms mounted.
export function useSpendField(set: Field['set'], price = 1, decimals = 6) {
  const source = useContext(SourceContext);
  return async (submit: (review?: SpendReview) => Promise<unknown>, emailAmount?: string) => {
    if (!source?.wallet) return emailAmount === undefined ? submit() : undefined;
    const review = emailAmount === undefined ? undefined
      : { amount: Number(emailAmount) * price, signal: source.lifetime.current.signal };
    if (review && (!Number.isFinite(review.amount) || review.amount <= 0)) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    const field = { set, price, decimals, review, opener };
    source.field.current = field;
    try { return await submit(review); }
    finally { if (source.field.current === field) source.field.current = undefined; }
  };
}

function adjust(field: Field, maximum: number) {
  // Truncate in token base units. Rounding up can cross the limit again.
  const price = parseUnits(field.price.toFixed(18), 18);
  if (price <= 0n) return;
  const raw = parseUnits(maximum.toFixed(2), 18) * 10n ** BigInt(field.decimals) / price;
  field.set(formatUnits(raw, field.decimals));
}

export function SpendHint({ amount, set, price = 1, decimals = 6, confirm, disabled }: {
  set: Field['set'];
  amount: string; price?: number; decimals?: number; confirm?: () => void; disabled: boolean;
}) {
  const source = useContext(SourceContext);
  const refresh = source?.refresh;
  useEffect(() => { refresh?.(); }, [refresh]);
  const limits = source?.limits;
  if (!limits || !Number.isFinite(price) || !(price > 0)) return null;
  const perTx = Number(limits.per_tx_usd);
  const free = Number(limits.free_today_usd);
  const daily = Number(limits.daily_usd);
  const maximum = Math.min(perTx, free);
  if (![perTx, free, daily].every(n => Number.isFinite(n) && n >= 0) || !(Number(amount) * price > maximum)) return null;
  return <div role="status" className="space-y-2 rounded-sm bg-surface-2 p-3 text-sm text-text">
    <p>{limitCopy(free < perTx, free < perTx ? daily : perTx, free)}</p>
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" variant="secondary" className="bg-surface-3" onClick={() => adjust({ set, price, decimals }, maximum)}>Set to {dollars(maximum)}</Button>
      {confirm && limits.confirm === 'email' && <Button type="button" size="sm" variant="link" disabled={disabled} onClick={confirm}>Confirm by e-mail</Button>}
    </div>
  </div>;
}

function confirmationError(error: unknown) {
  const fallback = 'We can’t send a code right now. Try again in a minute.';
  if (!(error instanceof PaxeerWalletError)) return fallback;
  const details = error.detail as { attempts_left?: number; available_at?: string };
  switch (error.code) {
    case 'confirmation_wrong': {
      const left = details.attempts_left;
      if (!left) return 'No tries left. Ask for a new code.';
      return `That code didn’t match. Try again. ${left} ${left === 1 ? 'try' : 'tries'} left.`;
    }
    case 'confirmation_used': return 'That code was already used. Ask for a new code.';
    case 'confirmation_expired': return 'That code expired. Ask for a new code.';
    case 'confirmation_mismatch': return 'That code is for another payment. Check the details and ask for a new code.';
    case 'confirmation_mail_failed': return 'The e-mail didn’t go through. Ask for a new code.';
    case 'confirmation_rate_limited': return 'Too many requests. Wait before trying again.';
    case 'confirmation_no_address': return 'Add an e-mail address to your wallet before trying again.';
    case 'confirmation_address_new': return `Your e-mail address is new. Try again after ${new Date(details.available_at!).toLocaleString()}.`;
    default: return fallback;
  }
}

function PaymentDialog({ prompt, field, perTx }: { prompt: SpendPrompt; field?: Field; perTx: number }) {
  const [challenge, setChallenge] = useState<Challenge>();
  const started = useRef(false);
  const running = useRef(false);
  const [fits, setFits] = useState(false);
  const [failedRead, setFailedRead] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'request' | 'confirm'>();
  const [now, setNow] = useState(Date.now);
  const [retryAt, setRetryAt] = useState(0);
  const retry = Math.max(0, Math.ceil((retryAt - now) / 1000));
  const expired = !!prompt.deadline && now >= prompt.deadline;
  const remaining = challenge ? Math.ceil((Date.parse(challenge.expires_at) - now) / 1000) : 0;
  const maximum = Math.min(prompt.maximum ?? NaN, prompt.review ? Infinity : perTx || Infinity);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!retryAt) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, retryAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [retryAt]);
  useEffect(() => {
    if (challenge && !busy) document.getElementById('payment-code')?.focus();
  }, [challenge, busy]);
  // An explicit e-mail press in the panel already requested this step.
  useEffect(() => {
    if (!prompt.review || started.current || !prompt.request || prompt.approval) return;
    started.current = true;
    void run('request');
  });
  async function run(action: 'request' | 'confirm' | 'pay') {
    if (running.current || busy || expired || retry || (prompt.deadline && Date.now() >= prompt.deadline)) return;
    if (action === 'confirm' && (!challenge || Date.parse(challenge.expires_at) <= Date.now())) return;
    running.current = true;
    setBusy(action === 'pay' ? 'confirm' : action);
    setCode('');
    setError('');
    setFailedRead(false);
    try {
      if (action === 'pay') await prompt.pay!();
      else if (action === 'request') {
        const result = await prompt.request!();
        setChallenge(result);
        setFits(!result);
      }
      else if (challenge && /^\d{6}$/.test(code)) await prompt.confirm!({ id: challenge.id, code });
    } catch (caught) {
      if (prompt.review && action === 'request') setFailedRead(true);
      setError(prompt.review && action === 'request' && !prompt.message
        ? 'We couldn’t check your limit. Try again.' : confirmationError(caught));
      if (caught instanceof PaxeerWalletError) {
        if (caught.code === 'confirmation_rate_limited') {
          const after = caught.retryAfter || '60';
          setRetryAt(/^\d+$/.test(after) ? Date.now() + Number(after) * 1000 : Date.parse(after));
        }
        if (['confirmation_expired', 'confirmation_used', 'confirmation_mismatch'].includes(caught.code) ||
            (caught.code === 'confirmation_wrong' && !(caught.detail as { attempts_left: number }).attempts_left))
          setChallenge(undefined);
      }
    } finally { running.current = false; setNow(Date.now()); setBusy(undefined); }
  }
  return <ModalDialog open aria-labelledby="payment-title" onClose={() => { if (busy !== 'confirm') prompt.cancel(); }}
    className="w-[calc(100%-2rem)] max-w-sm flex-col rounded-lg bg-surface-1 p-5 text-sm text-text shadow-modal">
    <form className="space-y-3" data-sentry-block="" onSubmit={event => { event.preventDefault(); void run('confirm'); }}>
      <h2 id="payment-title" className="text-lg font-semibold">{prompt.approval ? 'Spending approval' : 'Wallet payment'}</h2>
      {Number.isFinite(prompt.amount) && <p className="break-all">{paymentDollars(prompt.amount!)} dollars{prompt.receiver && ` to ${prompt.receiver}`}</p>}
      {prompt.review && prompt.approval && prompt.unlimited && <p className="break-all">Allow unlimited spending by {prompt.receiver}</p>}
      {fits ? <p>This payment is now within your limit.</p> : prompt.message && <p>{prompt.message}</p>}
      {prompt.approval && <p>No order has been placed.</p>}
      {expired ? <p role="alert">{expiredPrice}</p> : <>
        {challenge && (remaining > 0 ? <>
          <p>Code sent to {challenge.sent_to}. Expires in {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}.</p>
          <FormField id="payment-code" label="Six-digit code" inputProps={{
            type: 'text', inputMode: 'numeric', autoComplete: 'one-time-code', value: code, disabled: !!busy,
            onChange: event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6)),
          }} />
          <Button type="submit" fullWidth disabled={!!busy || !!retry || code.length !== 6}>Confirm payment</Button>
        </> : <p role="alert">That code expired. Ask for a new code.</p>)}
        {error && <p className="text-danger" role="alert">{error}</p>}
        {prompt.pay && (fits || prompt.approval) && <Button type="button" fullWidth data-autofocus disabled={!!busy}
          onClick={() => void run('pay')}>{prompt.approval ? 'Approve spending' : `Pay ${paymentDollars(prompt.amount!)} dollars`}</Button>}
        {prompt.request && !fits && <Button type="button" fullWidth data-autofocus disabled={!!busy || !!retry}
          variant={challenge ? 'secondary' : 'primary'} onClick={() => void run('request')}>
          {retry ? `Try again in ${retry}s` : busy === 'request' ? 'Sending…' : failedRead ? 'Try again' : challenge || error ? 'Send a new code' : 'Confirm by e-mail'}
        </Button>}
      </>}
      <div className="flex flex-wrap justify-end gap-2">
        {!fits && field && field.price > 0 && Number.isFinite(maximum) && <Button type="button" variant="secondary" disabled={!!busy}
          onClick={() => { prompt.cancel(); adjust(field, maximum); }}>Set to {dollars(maximum)}</Button>}
        <Button type="button" variant="ghost" disabled={busy === 'confirm'} onClick={prompt.cancel}>{expired ? 'Start again' : 'Cancel'}</Button>
      </div>
    </form>
  </ModalDialog>;
}
