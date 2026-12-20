'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  feeChoice,
  feeTokenAmount,
  type FeeChoice as FeeChoiceEntry,
  type IntentLeg,
  type ModuleProvider,
  type ModuleTransaction,
} from '@sidioralabs/paxeer-wallet';
import { Button, FactsCard, ListGroup, Notice, TextField } from '@/components/ui';
import { FOCUS_INSET, STROKE_STRONG, TYPE } from '@/components/ui/kit-styles';
import { SURFACE_FORM_WORDS as WORDS } from './config';
import { cn } from '@/lib/cn';
import {
  FOOTNOTE,
  GROUP,
  GROUP_ROW,
  RegionEmpty,
  SECTION_TITLE,
  SurfaceFrame,
  SurfaceHashRow,
} from './Surface';
import { SURFACE_WORDS, feeOutcomeWords, phaseWords } from './wording';
import { errorMessage, useFeeSelection, useSurfaceWallet, type FeeSelection } from './useSurface';

export interface FeeChoiceProps {
  readonly provider: ModuleProvider | null;
  readonly address: string | null;
  readonly transaction: ModuleTransaction | null;
  readonly selection: FeeSelection;
  readonly sidRate: string | null;
  readonly legs?: readonly IntentLeg[];
  readonly preferencePage?: boolean;
}

interface GasEstimate {
  readonly gasLimit: bigint;
  readonly gasPrice: bigint;
}

const QUANTITY = /^0x(?:0|[1-9a-fA-F][0-9a-fA-F]*)$/u;

export function quantity(value: unknown, field: string): bigint {
  if (typeof value !== 'string' || !QUANTITY.test(value))
    throw new Error(`${field} answered a malformed quantity`);
  return BigInt(value);
}

/** Words for an outcome code of the fee hook (R40); null for a cancellation by the user. */
export function reasonText(reason: string): string | null {
  return feeOutcomeWords(reason);
}

export function pathText(entry: FeeChoiceEntry): string {
  switch (entry.path.kind) {
    case 'native_gas':
      return `Signed with ${entry.path.method}; gas is paid in ${entry.denomination.symbol}`;
    case 'sponsored_batch':
      return `Signed with ${entry.path.method} as a ${entry.path.construction} construction and submitted through the ${entry.path.submit}; the sponsor is repaid in ${entry.denomination.symbol}`;
    case 'fee_token_preference':
      return `Signed with ${entry.path.method}; gas is charged in ${entry.path.setFeeDenom} through the fee token precompile ${entry.path.precompile}`;
  }
}

export function denominationText(entry: FeeChoiceEntry): string {
  const { symbol, name, decimals, native, token, denom } = entry.denomination;
  const source = native
    ? 'native coin'
    : entry.path.kind === 'sponsored_batch'
      ? `token ${token ?? ''}`
      : `fee denom ${denom ?? ''}`;
  return `${symbol} · ${name} · ${decimals} decimals · ${source}`;
}

export function FeeChoice({
  provider,
  address,
  transaction,
  selection,
  sidRate,
  legs = [],
  preferencePage = false,
}: FeeChoiceProps) {
  const helper = useMemo(() => feeChoice(), []);
  const [estimate, setEstimate] = useState<GasEstimate | null>(null);
  const [estimateError, setEstimateError] = useState<string | null>(null);
  const [maximumSid, setMaximumSid] = useState('');
  const maximumSidError =
    maximumSid &&
    (!/^(0|[1-9][0-9]*)(?:\.[0-9]{1,6})?$/u.test(maximumSid) || !/[1-9]/u.test(maximumSid))
      ? 'Enter a positive SID amount with at most 6 decimal places.'
      : null;

  useEffect(() => {
    let alive = true;
    setEstimate(null);
    setEstimateError(null);
    if (!provider || !address || !transaction) return undefined;
    void (async () => {
      try {
        const gasLimit = quantity(
          await provider.request({
            method: 'eth_estimateGas',
            params: [
              {
                from: address,
                to: transaction.to,
                data: transaction.data,
                value: `0x${transaction.value.toString(16)}`,
              },
            ],
          }),
          'eth_estimateGas'
        );
        const gasPrice = quantity(
          await provider.request({ method: 'eth_gasPrice', params: [] }),
          'eth_gasPrice'
        );
        if (alive) setEstimate({ gasLimit, gasPrice });
      } catch (cause) {
        if (alive) setEstimateError(errorMessage(cause));
      }
    })();
    return () => {
      alive = false;
    };
  }, [provider, address, transaction]);

  useEffect(() => {
    if (selection.choice !== 'sid_sponsored' || !transaction || !estimate) return;
    const match = /^(0|[1-9][0-9]*)(?:\.([0-9]{1,6}))?$/u.exec(maximumSid);
    if (!match) return;
    const maximum = BigInt(match[1] ?? '0') * 1_000_000n + BigInt((match[2] ?? '').padEnd(6, '0'));
    if (maximum <= 0n || maximum >= 1n << 256n) return;
    void selection.prepare(transaction, maximum, estimate.gasLimit * estimate.gasPrice);
  }, [selection.choice, selection.prepare, transaction, estimate, maximumSid]);

  const gasText = (entry: FeeChoiceEntry): string => {
    if (preferencePage)
      return entry.id === 'sid_sponsored' ? WORDS.sponsoredPerTransaction : WORDS.gasPerTransaction;
    if (estimateError) return SURFACE_WORDS.fee.estimateFailed;
    if (!estimate) return transaction ? 'estimating gas' : 'no transaction yet';
    const gasCost = estimate.gasLimit * estimate.gasPrice;
    if (entry.id === 'pax_gas') return helper.denominate('pax_gas', gasCost).display;
    if (sidRate === null) return 'the SID per PAX rate is not configured';
    return helper.denominate(entry.id, feeTokenAmount(gasCost, sidRate)).display;
  };

  const layerxLegs = legs.filter((leg) => leg.domain === 'layerx');
  const { choice, setChoice, feeDenom, denomError, updating, blocked, applyPreference } = selection;
  const preferenceAction =
    choice === 'sid_native' &&
    feeDenom !== null &&
    feeDenom !== helper.choice('sid_native').denomination.denom
      ? 'Use SID for gas'
      : choice === 'pax_gas' && feeDenom !== null && feeDenom !== ''
        ? 'Use PAX for gas'
        : null;

  const sponsoredLocked = ['signing', 'submitted', 'recovering', 'unknown'].includes(
    selection.sponsored.phase
  );
  const batch = selection.sponsored.batch;
  const sponsoredConfigured = Boolean(
    process.env.NEXT_PUBLIC_PAXEER_WALLET_API &&
    process.env.NEXT_PUBLIC_PAXEER_GAS_SPONSOR &&
    process.env.NEXT_PUBLIC_PAXEER_GAS_PAYMASTER
  );

  return (
    <section aria-label="Fee choice" className="flex flex-col gap-2">
      <h2 className={SECTION_TITLE}>Chain gas</h2>
      {/* phone: one row group of radio rows; desktop: a card of three segments (I-3, blueprint 4.15) */}
      <ul
        role="radiogroup"
        aria-label="Fee path"
        className={cn(GROUP, 'desktop:grid desktop:grid-cols-3 desktop:gap-1 desktop:p-1')}
      >
        {helper.choices.map((entry) => {
          const selected = choice === entry.id;
          return (
            <li key={entry.id} className={cn(GROUP_ROW, 'desktop:before:hidden')}>
              <button
                type="button"
                role="radio"
                aria-checked={selected}
                data-fee-choice={entry.id}
                onClick={() => setChoice(entry.id)}
                className={cn(
                  'flex min-h-row-tall w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left transition-colors duration-fast active:bg-pax-container-high',
                  'desktop:h-full desktop:flex-col desktop:flex-nowrap desktop:items-stretch desktop:gap-2 desktop:rounded-inset desktop:px-3',
                  selected &&
                    'desktop:bg-pax-card desktop:shadow-[inset_0_0_0_1.5px_var(--color-action-primary)]',
                  FOCUS_INSET
                )}
              >
                <span className="min-w-0 flex-1">
                  <span
                    data-role="label"
                    className={cn('block break-words text-pax-primary', TYPE.body)}
                  >
                    {entry.label}
                  </span>
                  <span className={cn('block text-pax-secondary', TYPE.footnote)}>
                    <span data-role="denomination" className="block break-words">
                      {denominationText(entry)}
                    </span>
                    <span className="sr-only"> · </span>
                    <span data-role="path" className="block break-words">
                      {pathText(entry)}
                    </span>
                  </span>
                </span>
                <span
                  data-role="gas"
                  className={cn(
                    // phone: the gas line takes its own row under the label and the mark, so double text never
                    // squeezes the label column (I-3)
                    'order-last w-full break-words tabular-nums text-pax-primary desktop:order-none',
                    TYPE.rowSubStrong
                  )}
                >
                  {gasText(entry)}
                </span>
                <span
                  aria-hidden="true"
                  className={cn(
                    'flex size-5 shrink-0 items-center justify-center rounded-full desktop:hidden',
                    selected ? 'bg-pax-fill' : STROKE_STRONG
                  )}
                >
                  {selected && <span className="size-2 rounded-full bg-pax-on-fill" />}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <p data-role="fee-denom" className={FOOTNOTE}>
        {feeDenom === null
          ? denomError
            ? SURFACE_WORDS.fee.denomUnknown
            : 'reading the fee token'
          : feeDenom === ''
            ? 'Fee token: none, gas is paid in PAX'
            : `Fee token: ${feeDenom}`}
      </p>
      {feeDenom !== null && denomError && (
        <p
          role="alert"
          data-reason={denomError}
          className={cn('px-1 text-pax-danger', TYPE.footnote)}
        >
          {SURFACE_WORDS.fee.denomUnknown}
        </p>
      )}
      {!preferencePage && blocked && (
        <p
          data-role="fee-blocked"
          data-reason={blocked}
          className={cn('px-1 text-pax-danger', TYPE.footnote)}
        >
          {reasonText(blocked)}
        </p>
      )}
      {preferenceAction && (
        <Button
          variant="secondary"
          size="block"
          data-action="fee-preference"
          disabled={updating}
          onClick={() => void applyPreference()}
          className="desktop:w-auto desktop:self-start"
        >
          {preferencePage ? WORDS.usePreference : preferenceAction}
        </Button>
      )}
      {preferencePage && !preferenceAction && choice !== 'sid_sponsored' && feeDenom !== null && (
        <p role="status" className={FOOTNOTE}>
          {WORDS.currentPreference}
        </p>
      )}
      {choice === 'sid_sponsored' && !sponsoredConfigured && (
        <p className={FOOTNOTE}>{SURFACE_WORDS.fee.stationUnset}</p>
      )}
      {!preferencePage && choice === 'sid_sponsored' && sponsoredConfigured && (
        <section aria-label="SID sponsored quote" className="mt-4 flex flex-col gap-3">
          <TextField
            label="Maximum SID (6 decimals)"
            aria-label="Maximum SID"
            inputMode="decimal"
            value={maximumSid}
            aria-invalid={maximumSidError !== null}
            aria-describedby={maximumSidError ? 'maximum-sid-error' : undefined}
            onChange={(event) => {
              selection.cancel();
              setMaximumSid(event.target.value);
            }}
            disabled={sponsoredLocked}
          />
          {maximumSidError && (
            <p
              id="maximum-sid-error"
              role="alert"
              className={cn('-mt-1 flex items-start gap-1.5 px-1 text-pax-danger', TYPE.footnote)}
            >
              {maximumSidError}
            </p>
          )}
          <FactsCard
            rows={[
              {
                label: 'Quote',
                value: (
                  <span>
                    {phaseWords(selection.sponsored.phase)}
                    <span data-role="sponsored-phase" hidden>
                      {selection.sponsored.phase}
                    </span>
                  </span>
                ),
              },
            ]}
          />
          {selection.sponsored.reason && reasonText(selection.sponsored.reason) && (
            <Notice
              tone="error"
              data-role="sponsored-reason"
              data-reason={selection.sponsored.reason}
            >
              {reasonText(selection.sponsored.reason)}
            </Notice>
          )}
          {batch && (
            <div data-role="sponsored-construction" className="flex flex-col gap-3">
              <FactsCard
                rows={[
                  {
                    label: 'SID payment',
                    value: (
                      <span data-role="sponsored-sid">
                        <span className="sr-only">SID payment: </span>
                        {helper.denominate('sid_sponsored', batch.quote.tokenAmount).display}
                      </span>
                    ),
                    emphasis: true,
                  },
                  {
                    label: 'Maximum',
                    value: (
                      <span data-role="sponsored-maximum">
                        <span className="sr-only">Maximum: </span>
                        {helper.denominate('sid_sponsored', batch.quote.maxTokenAmount).display}
                      </span>
                    ),
                  },
                  {
                    label: 'PAX gas',
                    value: (
                      <span data-role="sponsored-pax">
                        <span className="sr-only">PAX gas: </span>
                        {helper.denominate('pax_gas', batch.quote.gasCost).display}
                      </span>
                    ),
                  },
                ]}
              />
              <p className={cn('break-all', FOOTNOTE)}>
                Account {batch.account} · chain {batch.chainId.toString()} · expires{' '}
                {batch.quote.deadline.toString()}
              </p>
              {batch.calls.map((call, index) => (
                <p key={index} className={cn('break-all font-mono', FOOTNOTE)}>
                  Call {index}: {call.to} · {call.value.toString()} PAX atomic units · {call.data}
                </p>
              ))}
              <p data-role="sponsored-digest" className={cn('break-all font-mono', FOOTNOTE)}>
                {selection.sponsored.digest}
              </p>
            </div>
          )}
          <div className="flex flex-col gap-3 desktop:flex-row desktop:flex-wrap desktop:items-center">
            <Button
              size="block"
              data-action="sponsored-consent"
              disabled={selection.sponsored.phase !== 'quoted'}
              onClick={selection.approve}
              className="desktop:w-auto"
            >
              Approve this exact SID construction
            </Button>
            <Button
              variant="secondary"
              size="block"
              data-action="sponsored-cancel"
              onClick={selection.cancel}
              className="desktop:w-auto"
            >
              Cancel consent
            </Button>
            <Button
              variant="text"
              data-action="sponsored-recover"
              onClick={() => void selection.recover()}
            >
              Refresh retained station status
            </Button>
          </div>
          {selection.sponsored.txHash && (
            <ListGroup>
              <SurfaceHashRow
                label="Sponsored transaction"
                hash={selection.sponsored.txHash}
                role="sponsored-hash"
              />
            </ListGroup>
          )}
        </section>
      )}
      <h2 className={cn('mt-4', SECTION_TITLE)}>LayerX fees</h2>
      {layerxLegs.length === 0 ? (
        <RegionEmpty data-role="layerx-none">This action has no LayerX leg</RegionEmpty>
      ) : (
        <ul aria-label="LayerX fee per leg" className={GROUP}>
          {layerxLegs.map((leg) => (
            <li
              key={leg.index}
              data-layerx-leg={leg.index}
              className={cn(GROUP_ROW, 'flex min-h-row items-center gap-3 px-4 py-2')}
            >
              <span className={cn('min-w-0 flex-1 break-words text-pax-secondary', TYPE.body)}>
                Leg {leg.index} · {leg.mechanism}
              </span>
              <span className={cn('shrink-0 tabular-nums text-pax-primary', TYPE.bodyStrong)}>
                {leg.fee.amount} {leg.fee.currency}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function FeesView({
  sidRate,
  legs,
}: {
  sidRate: string | null;
  legs?: readonly IntentLeg[];
}) {
  const { provider, address } = useSurfaceWallet();
  const selection = useFeeSelection(provider, address);
  return (
    <SurfaceFrame title="Fees" connected={provider !== null}>
      <FeeChoice
        provider={provider}
        address={address}
        transaction={null}
        preferencePage
        selection={selection}
        sidRate={sidRate}
        legs={legs}
      />
    </SurfaceFrame>
  );
}
