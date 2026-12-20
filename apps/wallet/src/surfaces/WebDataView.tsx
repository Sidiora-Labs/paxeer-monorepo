'use client';

import { useEffect, useMemo, useState } from 'react';
import { formatUnits } from 'viem';
import {
  webData,
  WEB_DATA_KIND_FETCH,
  WEB_DATA_KIND_SEARCH,
  type WebDataModule,
  type IntentLeg,
  type ModuleTransaction,
} from '@sidioralabs/paxeer-wallet';
import { AlertCircle } from 'lucide-react';
import { Button, ListGroup, SegmentedControl, TextField } from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { FeeChoice } from './FeeChoice';
import {
  BuildError,
  checkField,
  FOOTNOTE,
  GROUP,
  GROUP_ROW,
  RegionEmpty,
  RegionLoading,
  RegionUnavailable,
  SECTION_TITLE,
  SendButton,
  SentResult,
  SurfaceFrame,
  TransactionPreview,
  buildOrError,
} from './Surface';
import {
  type SurfaceCapsState,
  errorMessage,
  parseSurfaceId,
  useFeeSelection,
  useModuleSend,
  useSurfaceWallet,
} from './useSurface';

export type WebDataAction = 'fetch' | 'search' | 'refund';

const ACTIONS: readonly { value: WebDataAction; label: string }[] = [
  { value: 'fetch', label: 'Fetch' },
  { value: 'search', label: 'Search' },
  { value: 'refund', label: 'Refund' },
];

export const DEFAULT_CALLBACK_GAS = '200000';

export interface WebDataViewProps {
  readonly sidRate: string | null;
  readonly caps: SurfaceCapsState;
  readonly refreshCaps: () => void;
  readonly legs?: readonly IntentLeg[];
}

const CAPS_ROW = cn(
  GROUP_ROW,
  'flex min-h-row-compact flex-wrap items-center gap-x-3 px-4 py-2.5 text-pax-primary',
  TYPE.rowSub
);
const CAPS_LABEL = 'shrink-0 text-pax-secondary';
const CAPS_VALUE = cn(
  'min-w-0 flex-1 break-all text-right tabular-nums text-pax-primary',
  TYPE.rowSubStrong
);

export function DrawCaps({
  caps,
  onRetry,
}: Pick<WebDataViewProps, 'caps'> & { onRetry?: () => void }) {
  return (
    <section aria-label="402 draws" data-caps-state={caps.state} className="flex flex-col gap-2">
      <h2 className={SECTION_TITLE}>402 draws</h2>
      {(!('budgetAvailability' in caps) || caps.budgetAvailability === 'unavailable') && (
        <p role="status" data-role="budgets-unavailable" className={FOOTNOTE}>
          Budget discovery is unavailable. Budget balances have not been read.
        </p>
      )}
      {caps.state === 'incomplete' && (
        <p data-role="caps-discovery" className={FOOTNOTE}>
          Indexed height {caps.indexedHeight ?? 'unknown'} · required finalized height{' '}
          {caps.finalizedHeight}
        </p>
      )}
      {caps.state === 'loading' ? (
        <RegionLoading rows={6} label="Reading verified account caps" />
      ) : 'reason' in caps ? (
        <RegionUnavailable onRetry={onRetry}>{caps.reason}</RegionUnavailable>
      ) : (
        <div className="flex flex-col gap-section">
          <ListGroup>
            <p data-role="caps-observation" className={CAPS_ROW}>
              {caps.observation.rung} · block {caps.observation.block_number}
            </p>
            <p data-role="caps-height" className={CAPS_ROW}>
              <span className={CAPS_LABEL}>Observed at block</span>{' '}
              <span className={CAPS_VALUE}>{caps.observation.block_number}</span>
            </p>
            <p data-role="caps-state-root" className={CAPS_ROW}>
              <span className={CAPS_LABEL}>State root</span>{' '}
              <span className={cn(CAPS_VALUE, 'font-mono')}>{caps.observation.state_root}</span>
            </p>
            <p data-role="caps-principal" className={CAPS_ROW}>
              <span className={CAPS_LABEL}>Principal</span>{' '}
              <span className={cn(CAPS_VALUE, 'font-mono')}>{caps.context.principal}</span>
            </p>
            <p data-role="caps-expiry" className={CAPS_ROW}>
              <span className={CAPS_LABEL}>Earliest grant expiry</span>{' '}
              <span className={CAPS_VALUE}>{caps.context.expires_at}</span>
            </p>
            <p data-role="caps-account" className={CAPS_ROW}>
              <span className={CAPS_LABEL}>Account</span>{' '}
              <span className={cn(CAPS_VALUE, 'font-mono')}>{caps.account_id}</span>
            </p>
          </ListGroup>
          {caps.history?.source === 'indexer' ? (
            <p
              data-role="caps-history"
              data-history-source="indexer"
              className={cn(FOOTNOTE, '-mt-4')}
            >
              Grants from the indexer · indexed height {caps.history.indexed_height ?? 'unknown'} ·
              chain height {caps.history.chain_height}
            </p>
          ) : caps.history?.source === 'chain_scan' ? (
            <p
              data-role="caps-history"
              data-history-source="chain_scan"
              className={cn(FOOTNOTE, '-mt-4')}
            >
              Grant history is limited to the chain scan window, blocks {caps.history.floor} to{' '}
              {caps.history.head}
            </p>
          ) : null}
          {caps.state === 'empty' ? (
            <RegionEmpty data-role="caps-empty">
              {caps.budgetAvailability === 'available'
                ? 'No budgets or grants at this verified observation.'
                : 'No grants at this verified observation.'}
            </RegionEmpty>
          ) : null}
          {caps.budgets.map((budget) => (
            <div key={budget.id} data-budget={budget.id} className={GROUP}>
              <p className={CAPS_ROW}>
                <span className={CAPS_LABEL}>Asset</span>{' '}
                <span className={cn(CAPS_VALUE, 'font-mono')}>{budget.asset}</span>
              </p>
              <p data-role="budget-cap" className={CAPS_ROW}>
                Period cap: {budget.limit} units · spent {budget.spent} · remaining{' '}
                {budget.remaining}
              </p>
              <p className={CAPS_ROW}>
                Window {budget.period_start} + {budget.period_length} · expiry {budget.expiry}
              </p>
              <p className={CAPS_ROW}>
                {budget.revoked ? 'Revoked' : budget.closed ? 'Closed' : 'Open'}
              </p>
            </div>
          ))}
          {caps.grants.map((grant) => (
            <div key={grant.id} data-grant={grant.id} className={GROUP}>
              <p className={CAPS_ROW}>
                <span className={CAPS_LABEL}>Asset</span>{' '}
                <span className={cn(CAPS_VALUE, 'font-mono')}>{grant.asset}</span>
              </p>
              <p data-role="draw-cap" className={CAPS_ROW}>
                Per-draw cap: {grant.per_draw_maximum} units
              </p>
              <p data-role="allowance-cap" className={CAPS_ROW}>
                Allowance cap: {grant.allowance} units · drawn {grant.drawn_this_period}
              </p>
              <p className={CAPS_ROW}>
                {grant.recurring
                  ? `Window ${grant.window_start} + ${grant.window_length}`
                  : 'One allowance'}{' '}
                · expiry {grant.expiration}
              </p>
              <p className={CAPS_ROW}>
                {grant.revoked ? 'Revoked' : grant.invoice_settled ? 'Settled' : 'Open'}
              </p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export function buildWebDataRequest(
  module: WebDataModule,
  action: WebDataAction,
  query: string,
  callbackGas: string,
  requestId: string,
  callFee: bigint | null
): ModuleTransaction | null {
  if (action === 'refund') return requestId ? module.refund(parseSurfaceId(requestId, 64)) : null;
  if (!query || callFee === null) return null;
  const kind = action === 'fetch' ? WEB_DATA_KIND_FETCH : WEB_DATA_KIND_SEARCH;
  return module.request(kind, query, parseSurfaceId(callbackGas, 64), callFee);
}

export function WebDataView({ sidRate, caps, refreshCaps, legs }: WebDataViewProps) {
  const { provider, address } = useSurfaceWallet();
  const surfaceModule = useMemo(() => (provider ? webData(provider) : null), [provider]);
  const fee = useFeeSelection(provider, address);
  const state = useModuleSend(surfaceModule, provider, address, fee);
  useEffect(() => {
    if (state.sent?.status === 'confirmed') refreshCaps();
  }, [state.sent?.hash, state.sent?.status, refreshCaps]);
  const [action, setAction] = useState<WebDataAction>('fetch');
  const [query, setQuery] = useState('');
  const [callbackGas, setCallbackGas] = useState(DEFAULT_CALLBACK_GAS);
  const [requestId, setRequestId] = useState('');
  const [callFee, setCallFee] = useState<bigint | null>(null);
  const [feeError, setFeeError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setCallFee(null);
    setFeeError(null);
    if (!surfaceModule) return undefined;
    surfaceModule.fee().then(
      (value) => {
        if (alive) setCallFee(value);
      },
      (cause: unknown) => {
        if (alive) setFeeError(errorMessage(cause));
      }
    );
    return () => {
      alive = false;
    };
  }, [surfaceModule]);

  const built = useMemo(() => {
    if (!surfaceModule) return { value: null, error: null };
    return buildOrError<ModuleTransaction | null>(() => {
      return buildWebDataRequest(surfaceModule, action, query, callbackGas, requestId, callFee);
    });
  }, [surfaceModule, action, query, callbackGas, requestId, callFee]);

  const requestIdError = checkField(requestId, (text) => parseSurfaceId(text, 64));
  const callbackGasError = checkField(callbackGas, (text) => parseSurfaceId(text, 64));
  const fieldShown = Boolean(action === 'refund' ? requestIdError : callbackGasError);

  const missing =
    action === 'refund'
      ? requestId
        ? undefined
        : 'Enter a request id'
      : !query
        ? action === 'fetch'
          ? 'Enter a URL'
          : 'Enter a search query'
        : callFee === null
          ? feeError
            ? 'Request fee unavailable'
            : 'Reading the request fee'
          : undefined;

  return (
    <SurfaceFrame
      title="Web data"
      connected={surfaceModule !== null}
      form={
        <>
          <SegmentedControl
            label="Web data action"
            value={action}
            options={ACTIONS}
            onChange={setAction}
          />
          {action === 'refund' ? (
            <TextField
              label="Request id"
              name="requestId"
              inputMode="numeric"
              value={requestId}
              error={requestIdError ?? undefined}
              onChange={(e) => setRequestId(e.target.value)}
            />
          ) : (
            <>
              <TextField
                label={action === 'fetch' ? 'URL' : 'Search query'}
                name="query"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <TextField
                label="Callback gas"
                name="callbackGas"
                inputMode="numeric"
                value={callbackGas}
                error={callbackGasError ?? undefined}
                onChange={(e) => setCallbackGas(e.target.value)}
              />
              <ListGroup>
                <p
                  data-role="call-value"
                  data-reason={feeError ?? undefined}
                  className={cn(
                    GROUP_ROW,
                    'flex min-h-row-compact items-center gap-2 px-4 py-2.5 tabular-nums',
                    feeError ? 'text-pax-primary' : 'text-pax-secondary',
                    TYPE.rowSub
                  )}
                >
                  {feeError && (
                    <AlertCircle
                      aria-hidden="true"
                      className="size-icon-sm shrink-0 text-pax-danger"
                    />
                  )}
                  <span className="min-w-0 break-words">
                    {feeError
                      ? 'The request fee could not be read.'
                      : callFee === null
                        ? 'Reading the request fee'
                        : `This call carries ${formatUnits(callFee, 18)} PAX`}
                  </span>
                </p>
              </ListGroup>
            </>
          )}
          <BuildError error={built.error} fieldShown={fieldShown} />
          <SendButton
            label={action === 'refund' ? 'Request refund' : 'Send request'}
            missing={missing}
            transaction={built.value}
            blocked={fee.blocked}
            state={state}
          />
        </>
      }
    >
      <TransactionPreview transaction={built.value} />
      <FeeChoice
        provider={provider}
        address={address}
        transaction={built.value}
        selection={fee}
        sidRate={sidRate}
        legs={legs}
      />
      <SentResult state={state} />
      <div className="flex flex-col gap-2">
        <DrawCaps caps={caps} onRetry={refreshCaps} />
        <Button variant="text" size="inline" className="self-start" onClick={refreshCaps}>
          Refresh caps
        </Button>
      </div>
    </SurfaceFrame>
  );
}
