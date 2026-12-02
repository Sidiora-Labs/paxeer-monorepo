'use client';

/** Security — top-10 holder concentration and risk score; hidden when neither is known. */

import { Facts } from './Facts';
import { SvgIcon } from '@/components/ui/SvgIcon';
import { DetailSection } from './Section';

const RISK_GREEN = 30;
const RISK_AMBER = 60;

export interface SecurityCardProps {
  top10Pct: number;
  riskRating: number | null;
}

export function SecurityCard({ top10Pct, riskRating }: SecurityCardProps) {
  if (top10Pct <= 0 && riskRating === null) return null;
  const riskInk =
    riskRating === null
      ? ''
      : riskRating <= RISK_GREEN
        ? 'text-pax-success'
        : riskRating <= RISK_AMBER
          ? 'text-pax-warning'
          : 'text-pax-danger';
  return (
    <DetailSection title="Security">
      <Facts
        facts={[
          top10Pct > 0 && {
            label: (
              <span className="inline-flex items-center gap-1.5">
                Top 10 holders
                <SvgIcon name="shield" className="size-icon-sm" />
              </span>
            ),
            value: `${top10Pct.toFixed(2)}%`,
          },
          riskRating !== null && { label: 'Risk score', value: <span className={riskInk}>{riskRating}/100</span> },
        ]}
      />
    </DetailSection>
  );
}
