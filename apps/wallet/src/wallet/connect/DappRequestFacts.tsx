'use client';

import { ApprovalSummary } from '@/components/ui/primitives';
import { useLocale } from '@/providers/LocaleProvider';
import {
  dappApprovalMessages,
  type DappApprovalMessages,
} from '@/lib/locale/dapp-approval-messages';
import type { DappFacts } from './runtime';

export function DappRequestFacts({ facts }: { facts: DappFacts }) {
  const { locale } = useLocale();
  const wording = dappApprovalMessages(locale);
  const riskNames = [
    'blocklisted',
    'lookalike_of',
    'unlimited_approval',
    'permit',
    'set_approval_for_all',
    'contract_transfer',
    'simulation_failed',
  ];
  let origin = facts.origin;
  try {
    origin = new URL(facts.origin).origin;
  } catch {
    /* Show the supplied text without navigating. */
  }
  return (
    <div className="wallet-space-y-4">
      <ApprovalSummary
        rows={[
          { label: wording.origin, value: <bdi className="break-all">{origin}</bdi> },
          { label: wording.status, value: wording[facts.origin_status] },
          ...(facts.lookalike_of
            ? [{ label: wording.lookalike_of, value: facts.lookalike_of }]
            : []),
          {
            label: wording.risk,
            value: facts.risk.length
              ? facts.risk
                  .map((risk) =>
                    riskNames.includes(risk) ? wording[risk as keyof DappApprovalMessages] : risk
                  )
                  .join(' · ')
              : wording.noRisk,
          },
          {
            label: wording.simulation,
            value: facts.simulation
              ? `${facts.simulation.ok ? wording.passed : wording.failed}${facts.simulation.revert_reason ? `: ${facts.simulation.revert_reason}` : ''}`
              : wording.unavailable,
          },
          ...(facts.simulation ? [{ label: wording.gas, value: facts.simulation.gas }] : []),
        ]}
      />
      {facts.origin_status === 'unverified' && (
        <p role="note" className="text-footnote text-pax-secondary">
          {wording.unverifiedWarning}
        </p>
      )}
    </div>
  );
}
