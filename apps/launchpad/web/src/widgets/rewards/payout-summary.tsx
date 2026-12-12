import { MaskedAmount } from '../profile/balance-visibility';
import { formatUsdl } from '@/utils/format';

export interface PayoutSummary {
  fundedRaw: string;
  pendingReviewRaw: string;
  paidRaw: string;
  lastPaidRaw?: string | null;
  settlement: { available: boolean };
}

export function payoutAmount(raw: string) {
  return formatUsdl(raw, { fractionDigits: 6, trimFraction: true });
}

export function PayoutDetails({ summary, compact = false }: { summary: PayoutSummary; compact?: boolean }) {
  const amounts = [
    ['Waiting for payout', summary.fundedRaw],
    ['In review', summary.pendingReviewRaw],
    ['Paid out', summary.paidRaw],
    ['Last payout', summary.lastPaidRaw],
  ] as const;
  return (
    <div className="space-y-2">
      <p className="text-text-muted">{summary.settlement.available
        ? 'Paid to your wallet automatically.'
        : 'Payouts are not open yet. When they start, payments go to your wallet automatically.'}</p>
      <dl className="space-y-1">
        {amounts.map(([label, raw]) => (
          <div key={label} className="flex flex-wrap justify-between gap-x-3">
            <dt className="text-text-muted">{label}</dt>
            <dd className="min-w-0 break-all font-semibold tabular-nums text-text">
              {raw ? <MaskedAmount>{payoutAmount(raw)}</MaskedAmount> : compact ? 'None yet' : 'No payout yet'}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
