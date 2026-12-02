'use client';

/** Security — top-10 holder concentration and risk score; hidden when neither is known. */

import { Facts } from './Facts';
import { SvgIcon } from '@/components/ui/SvgIcon';
import { DetailSection } from './Section';
import { formatNumber, formatPercent } from '@/lib/locale/formatters';
import { useTokenDetailWords, useTokenDetailLocale } from './words';

const RISK_GREEN = 30;
const RISK_AMBER = 60;

export interface SecurityCardProps {
  top10Pct: number;
  riskRating: number | null;
}

export function SecurityCard({ top10Pct, riskRating }: SecurityCardProps) {
  const words = useTokenDetailWords();
  const locale = useTokenDetailLocale();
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
    <DetailSection title={words.security}>
      <Facts
        facts={[
          top10Pct > 0 && {
            label: (
              <span className="inline-flex min-w-0 flex-wrap items-center gap-2">
                {words.top10Holders}
                <SvgIcon name="shield" className="size-icon-sm shrink-0" />
              </span>
            ),
            value: formatPercent(top10Pct, locale),
          },
          riskRating !== null && {
            label: words.riskScore,
            value: (
              <span className={riskInk}>
                {formatNumber(riskRating, locale)}/{formatNumber(100, locale)}
              </span>
            ),
          },
        ]}
      />
    </DetailSection>
  );
}
