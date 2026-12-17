'use client';

import type { ReactNode } from 'react';
import { CircleAlert, CircleCheck, Info, LoaderCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { GetUsdl } from '@/widgets/funding/get-usdl';
import { KeyValueRow } from '@/ui/primitives';
import { formatTokenAmount, formatUsdl } from '@/utils/format';
import { CREATION_FEE_RAW } from './creation-domain';
import type { creationFunding, FundingRead } from './creation-adapters';
import { INSUFFICIENT_GAS_COPY, INSUFFICIENT_USDL_COPY } from './launch-copy';

export type FundingPlan = ReturnType<typeof creationFunding>;

export const fundingCopy: Record<FundingPlan['state'], string> = {
  balance_loading: 'Checking your balance...',
  funding_unavailable: 'Something changed. Refresh and try again',
  insufficient_usdl: INSUFFICIENT_USDL_COPY,
  insufficient_gas: INSUFFICIENT_GAS_COPY,
  approval_required: "Approve unlimited USDL spending once for launches and trades",
  signable: 'Ready to create',
};

export interface FeeSummaryProps {
  read: FundingRead | null;
  plan: FundingPlan | null;
  firstBuyRaw: string;
  /** True when the read shown is older than the live review window. */
  stale?: boolean;
  submitted?: boolean;
  error?: string | null;
  action?: ReactNode;
  className?: string;
}

export function FeeSummary({ read, plan, firstBuyRaw, stale = false, submitted = false, error = null, action, className }: FeeSummaryProps) {
  const feeRaw = read?.cost.protocolFeeRaw ?? CREATION_FEE_RAW.toString();
  const gasLabel = read ? (read.gasStage === 'approval' ? 'Network fee (approval)' : 'Network fee') : 'Network fee';
  const gas = read ? `${formatTokenAmount(read.cost.gasEstimatePaxRaw, 18, { maxFraction: 6, compact: false })} PAX` : null;
  const firstBuy = firstBuyRaw !== '0' ? formatUsdl(firstBuyRaw) : null;
  const balanceWarning = firstBuy ? INSUFFICIENT_USDL_COPY : 'Not enough USDL. You need the 1 USDL fee';
  const tone = plan?.state === 'signable' ? 'success' : plan?.state === 'approval_required' || plan?.state === 'balance_loading' ? 'muted' : plan ? 'danger' : 'muted';
  const StatusIcon = plan?.state === 'signable' ? CircleCheck : plan?.state === 'balance_loading' ? LoaderCircle : plan && plan.state !== 'approval_required' ? CircleAlert : Info;

  return (
    <div className={cn('flex flex-col gap-3', className)}>
      <dl data-create-fees className="flex flex-col gap-1 rounded-sm bg-surface-2 px-3 py-2">
        <KeyValueRow label="Creation fee" value={formatUsdl(feeRaw)} />
        <KeyValueRow label={gasLabel} value={gas ?? (!submitted ? <span className="text-xs font-normal text-text-faint">shown before you confirm</span> : null)} />
        {firstBuy ? <KeyValueRow label="First buy" value={firstBuy} /> : null}
        {read ? <KeyValueRow label="Your USDL" value={formatUsdl(read.balances.usdl)} /> : null}
        {read ? <KeyValueRow label="Your PAX" value={`${formatTokenAmount(read.balances.pax, 18, { maxFraction: 4, compact: false })} PAX`} /> : null}
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {error ? (
          <p role="alert" className="inline-flex items-start gap-2 text-sm text-danger">
            <CircleAlert aria-hidden="true" className="mt-0.5 size-icon-md shrink-0" />
            <span>{error === INSUFFICIENT_USDL_COPY ? balanceWarning : error}</span>
          </p>
        ) : plan ? (
          <p role="status" className={cn('inline-flex items-start gap-2 text-sm', tone === 'success' ? 'text-success' : tone === 'danger' ? 'text-danger' : 'text-text-muted')}>
            <StatusIcon aria-hidden="true" className={cn('mt-0.5 size-icon-md shrink-0', plan.state === 'balance_loading' && 'animate-spin')} />
            <span>{plan.state === 'insufficient_usdl' ? balanceWarning : plan.state === 'approval_required' && read?.order?.atomic ? 'Ready to create' : fundingCopy[plan.state]}{stale ? '. Updates when you create' : ''}</span>
          </p>
        ) : submitted ? null : (
          <p className="inline-flex items-start gap-2 text-sm text-text-faint">
            <Info aria-hidden="true" className="mt-0.5 size-icon-md shrink-0" />
            <span>Creating a coin costs 1 USDL plus a small network fee in PAX</span>
          </p>
        )}
        {plan?.state === 'insufficient_usdl' || plan?.state === 'insufficient_gas' || error?.startsWith('Not enough') ? <GetUsdl /> : null}
        {action}
      </div>
    </div>
  );
}
