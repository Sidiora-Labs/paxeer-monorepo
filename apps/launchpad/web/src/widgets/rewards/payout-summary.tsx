import { useEffect } from 'react';
import { MaskedAmount, useBalanceVisibility } from '../profile/balance-visibility';
import { explorerTransactionUrl } from '@/core/clients/explorer-api';
import { formatUsdl, shortAddress } from '@/utils/format';

export interface PayoutSummary {
  payoutDueAt?: number;
  accruedRaw?: string;
  eligibleRaw?: string;
  fundedRaw: string;
  pendingReviewRaw: string;
  paidRaw: string;
  lastPaidRaw?: string | null;
  lastPaidTx?: string;
  settlement: { available: boolean; reason?: string };
}

export function payoutAmount(raw: string) {
  return formatUsdl(raw, { fractionDigits: 6, trimFraction: true });
}

function payoutMessage({ available, reason }: PayoutSummary['settlement']) {
  if (available) return 'Paid to your wallet automatically.';
  if (reason === 'waiting for funding') return 'Waiting for funding. New rewards are not being paid right now.';
  if (reason === 'cap reached') return 'Payout limit reached. Your payable rewards will wait.';
  if (reason === 'paused') return 'Payouts are paused. Payments resume automatically.';
  return 'Payouts are not open yet. When they start, payments go to your wallet automatically.';
}

// What was earned but will not be paid: over the daily limits, or on a day without funding.
function notPaidRaw(earned: string | undefined, { fundedRaw, pendingReviewRaw, paidRaw }: PayoutSummary) {
  if (earned === undefined) return null;
  const rest = BigInt(earned) - BigInt(fundedRaw) - BigInt(pendingReviewRaw) - BigInt(paidRaw);
  return rest > 0n ? rest.toString() : null;
}

type Refresh = (options: { cancelRefetch: false }) => Promise<unknown>;

// Start at UTC day close. Keep the short interval only through the usual
// inclusion window, then back off. Unmounted or hidden panels do no work.
function usePayoutRefresh(dueAt: number | undefined, available: boolean, refresh?: Refresh) {
  useEffect(() => {
    if (!refresh || !dueAt || !Number.isSafeInteger(dueAt)) return;
    const close = dueAt * 1000;
    let timer: ReturnType<typeof setTimeout>;
    let active = true;
    let busy = false;
    let attempts = 0;
    const read = refresh;
    function schedule() {
      clearTimeout(timer);
      if (!active || document.hidden || busy) return;
      const untilClose = close - Date.now();
      const delay = !available ? 30000 : attempts < 12 ? 500 : 15000;
      timer = setTimeout(async () => {
        if (!active || document.hidden) return;
        busy = true;
        attempts++;
        try { await read({ cancelRefetch: false }); }
        finally { busy = false; schedule(); }
      }, Math.max(untilClose, delay));
    }
    schedule();
    document.addEventListener('visibilitychange', schedule);
    return () => {
      active = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [dueAt, available, refresh]);
}

export function PayoutDetails({ summary, compact = false, refresh }: { summary: PayoutSummary; compact?: boolean; refresh?: Refresh }) {
  usePayoutRefresh(summary.payoutDueAt, summary.settlement.available, refresh);
  const { hidden } = useBalanceVisibility();
  const accrued = summary.accruedRaw ?? summary.eligibleRaw;
  const notPaid = notPaidRaw(accrued, summary);
  const tx = summary.lastPaidTx;
  const href = !hidden && tx && summary.lastPaidRaw ? explorerTransactionUrl(tx) : null;
  const amounts = [
    ['Earned', accrued],
    [accrued === undefined ? 'Waiting for payout' : 'Payable', summary.fundedRaw],
    ['In review', summary.pendingReviewRaw],
    [accrued === undefined ? 'Paid out' : 'Paid', summary.paidRaw],
    ['Not paid', notPaid],
    ['Last payout', summary.lastPaidRaw],
  ] as const;
  return (
    <div className="min-w-0 space-y-2">
      <p role="status" className="text-text-muted">{payoutMessage(summary.settlement)}</p>
      <dl className="space-y-1">
        {amounts.map(([label, raw]) => (label === 'Earned' && raw === undefined) || (label === 'Not paid' && !raw) ? null : (
          <div key={label} className="flex flex-wrap justify-between gap-x-3">
            <dt className="text-text-muted">{label}</dt>
            <dd className="min-w-0 break-all font-semibold tabular-nums text-text">
              {raw ? <MaskedAmount>{payoutAmount(raw)}</MaskedAmount> : compact ? 'None yet' : 'No payout yet'}
            </dd>
          </div>
        ))}
        {href && tx && <div className="flex flex-wrap items-center justify-between gap-x-3">
          <dt className="text-text-muted">Transaction</dt>
          <dd><a href={href} title={tx} aria-label={`View payout transaction ${tx} on Paxscan`}
            target="_blank" rel="noopener noreferrer" className="inline-flex min-h-8 items-center font-mono text-accent underline underline-offset-4">{shortAddress(tx)}</a></dd>
        </div>}
      </dl>
      {notPaid && !compact && <p className="text-text-muted">Not paid is what you earned above the daily limits or on days without funding.</p>}
    </div>
  );
}
