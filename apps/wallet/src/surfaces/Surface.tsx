'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { AlertCircle } from 'lucide-react';
import type { ModuleTransaction } from '@sidioralabs/paxeer-wallet';
import {
  AmountCell,
  Button,
  EmptyState,
  FactsCard,
  HashRow,
  ListGroup,
  Notice,
  PinnedActions,
  Skeleton,
} from '@/components/ui';
import { TYPE, shortForm } from '@/components/ui/kit-styles';
import { TwoColumn } from '@/widgets/shell/desktop/TwoColumn';
import { cn } from '@/lib/cn';
import { formatField, type ModuleSend } from './useSurface';
import { SURFACE_WORDS, fieldWords, readWords, sendOutcomeWords } from './wording';

/* ------------------------------------------------------------------ recipes of the surface pages */

/**
 * Row group: the rows of one region sit in one rounded card on the card surface, divided by hairlines that
 * start 16 from the leading edge. On the desktop the group takes the desktop card form (radius and hairline).
 */
// the kit's ListGroup renders a div: lists (ul), term lists (dl) and groups with a data mark take this class
export const GROUP = 'flex w-full flex-col overflow-hidden rounded-card bg-pax-card';

/** One row inside a group; every row after the first draws the hairline above itself. */
export const GROUP_ROW = cn(
  'relative w-full',
  "before:absolute before:left-4 before:right-0 before:top-0 before:h-px before:bg-pax-separator before:content-['']",
  'first:before:hidden'
);

/** Value row: label start, value end, 44 one-line (K-6). */
export const VALUE_ROW = cn(GROUP_ROW, 'flex min-h-row-compact items-center gap-3 px-4 py-2.5');
export const VALUE_LABEL = cn('min-w-0 flex-1 text-pax-secondary', TYPE.rowSub);
export const VALUE_TEXT = cn(
  'min-w-0 max-w-[60%] break-all text-right tabular-nums text-pax-primary',
  TYPE.rowSubStrong
);

/** Section title above a group (K-8): 13 uppercase secondary, wraps, never cut. */
export const SECTION_TITLE = cn('px-1 text-pax-secondary', TYPE.eyebrow);

/** Footnote under a group. */
export const FOOTNOTE = cn('px-1 text-pax-secondary', TYPE.footnote);

/** A region of the page: its section title, then its group, 8 apart; regions sit 24 apart (PV-1). */
export function SurfaceRegion({
  label,
  title,
  children,
  className,
  ...data
}: {
  label: string;
  title?: string;
  children: ReactNode;
  className?: string;
} & { [key: `data-${string}`]: string | undefined }) {
  return (
    <section aria-label={label} className={cn('flex flex-col gap-2', className)} {...data}>
      {title && <h2 className={SECTION_TITLE}>{title}</h2>}
      {children}
    </section>
  );
}

/** Region placeholder (K-19): rows of the final size with a pulse. */
export function RegionLoading({ rows = 3, label }: { rows?: number; label: string }) {
  return (
    <div aria-busy="true">
      <p role="status" className="sr-only">
        {label}
      </p>
      <ListGroup>
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className={cn(VALUE_ROW, 'animate-pulse')} aria-hidden="true">
            <Skeleton tone="card" className="w-2/5" />
            <span className="flex-1" />
            <Skeleton tone="card" className="w-1/4" />
          </div>
        ))}
      </ListGroup>
    </div>
  );
}

/** Region empty (K-20): one muted sentence inside its card. */
export function RegionEmpty({ children, ...data }: { children: ReactNode } & {
  [key: `data-${string}`]: string | undefined;
}) {
  return (
    <ListGroup>
      <p {...data} className={cn('px-4 py-3 text-pax-secondary', TYPE.rowSub)}>
        {children}
      </p>
    </ListGroup>
  );
}

/** Region unavailable (K-28): a destructive icon, the line that names what did not answer, and Try again. */
export function RegionUnavailable({
  children,
  onRetry,
  role = 'status',
}: {
  children: ReactNode;
  onRetry?: () => void;
  role?: 'status' | 'alert';
}) {
  return (
    <ListGroup>
      <div className="flex flex-col gap-3 px-4 py-3">
      <p
        role={role}
        data-reason={typeof children === 'string' ? children : undefined}
        className={cn('flex items-start gap-2 text-pax-primary', TYPE.rowSub)}
      >
        <AlertCircle aria-hidden="true" className="mt-0.5 size-glyph shrink-0 text-pax-danger" />
        <span className="min-w-0 break-words">{typeof children === 'string' ? readWords(children) : children}</span>
      </p>
      {onRetry && (
        <Button variant="secondary" size="compact" className="self-start" onClick={onRetry}>
          Try again
        </Button>
      )}
      </div>
    </ListGroup>
  );
}

/* ------------------------------------------------------------------ frame */

/** Room under the details for the pinned main button: button + 16 gap + 16 edge + the bottom inset. */
const PINNED_PAD =
  'pb-[calc(var(--safe-area-bottom)+var(--size-button)+var(--space-8))] desktop:pb-0';

/**
 * The surface region. On a phone the form comes first and the details follow in one column, with the main
 * button pinned. On the desktop the form is a card in the end column at the form width, the details take the
 * main column, and the main button sits in flow as the last row of the form card.
 */
export function SurfaceFrame({
  title,
  connected,
  form,
  children,
}: {
  title: string;
  connected: boolean;
  /** Fields, action choice and the main button; absent for a surface without a send (Fees). */
  form?: ReactNode;
  /** Preview, fee choice, result and the surface's lists. */
  children?: ReactNode;
}) {
  if (!connected) {
    return (
      <section aria-label={title} className="px-4 desktop:px-0 desktop:pt-4">
        <EmptyState
          icon="wallet"
          title={`Connect a wallet to use ${title}`}
          titleRole="not-connected"
          action={{ label: 'Go to wallet', href: '/' }}
        />
      </section>
    );
  }
  const formCard = form && (
    <div
      data-surface-form=""
      className={cn(
        'flex min-w-0 flex-col gap-4',
        'desktop:rounded-card desktop:bg-pax-container desktop:p-4 desktop:shadow-[inset_0_0_0_1px_var(--color-border-subtle)]'
      )}
    >
      {form}
    </div>
  );
  const details = children && (
    <div data-surface-details="" className="flex min-w-0 flex-col gap-section">
      {children}
    </div>
  );
  return (
    <section
      aria-label={title}
      className={cn(
        'px-4 pt-6 desktop:px-0 desktop:pt-8',
        form ? PINNED_PAD : 'pb-[calc(var(--safe-area-bottom)+var(--space-8))]',
        !form && 'desktop:max-w-settings-pane'
      )}
    >
      {form ? (
        // the form column comes first in the document and the keyboard order, at the end on screen (R34)
        <TwoColumn
          main={details}
          side={formCard}
          sideWidth={480}
          gap={48}
          sideFirstInDom
          sideFirstBelowSplit
        />
      ) : (
        details
      )}
    </section>
  );
}

export function TransactionPreview({
  transaction,
  symbol = 'PAX',
}: {
  transaction: ModuleTransaction | null;
  symbol?: string;
}) {
  if (!transaction) return null;
  return (
    <SurfaceRegion label="Transaction" title="Transaction">
      <div data-role="preview">
        <FactsCard
          rows={[
            { label: 'To', value: <AddressValue address={transaction.to} /> },
            { label: 'Method', value: transaction.data.slice(0, 10) },
            {
              label: 'Value',
              value: `${transaction.value.toString(10)} wei ${symbol}`,
              emphasis: true,
            },
          ]}
        />
      </div>
    </SurfaceRegion>
  );
}

/** Address in rows: the short form shown, the full address read by assistive technology. */
export function AddressValue({ address }: { address: string }) {
  return (
    <>
      <span aria-hidden="true" className="font-mono">
        {shortForm(address)}
      </span>
      <span className="sr-only">{address}</span>
    </>
  );
}

/** What the disabled main button names (K-2). */
function missingLabel(
  transaction: ModuleTransaction | null,
  blocked: string | null,
  label: string,
  missing: string | undefined
): string {
  if (blocked !== null) return 'Choose another fee path';
  // Every field is filled but nothing could be built: the field errors say why.
  if (!transaction) return missing ?? 'Correct the fields above';
  return label;
}

export function SendButton({
  label,
  transaction,
  blocked,
  state,
  missing,
}: {
  label: string;
  transaction: ModuleTransaction | null;
  blocked: string | null;
  state: ModuleSend;
  /** The label of the disabled button while the form is not complete ("Enter an amount"). */
  missing?: string;
}) {
  const sendWords = state.error ? sendOutcomeWords(state.error) : null;
  return (
    <div className="flex flex-col gap-4 desktop:mt-2">
      {state.error && (
        // R40: a message that names no field sits under the form, above the main button; the hook's own text
        // stays under the role mark in SentResult for the checks and is never shown.
        <div>
          {sendWords && (
            <Notice tone="error" data-role="send-failure">
              {sendWords}
            </Notice>
          )}
        </div>
      )}
      <PinnedActions
        variant="page"
        fill="page"
        className="desktop:static desktop:max-w-none desktop:px-0 desktop:before:hidden"
      >
        <Button
          data-action="send"
          size="block"
          loading={state.sending}
          leading={state.sending ? <span /> : undefined}
          disabled={!transaction || blocked !== null || state.sending}
          onClick={() => {
            if (transaction) void state.send(transaction);
          }}
        >
          {state.approving
            ? 'Approving'
            : state.sending
              ? 'Sending'
              : missingLabel(transaction, blocked, label, missing)}
        </Button>
      </PinnedActions>
    </div>
  );
}

/** Transaction-hash row (9.8) in a group; the full hash is also kept under the role mark for the checks. */
export function SurfaceHashRow({
  label,
  hash,
  role,
}: {
  label: string;
  hash: string;
  role: string;
}) {
  const explorable = /^0x[0-9a-fA-F]{64}$/u.test(hash);
  return (
    <div>
      <HashRow
        label={label}
        hash={hash}
        display={shortForm(hash)}
        copyLabel="Copy transaction hash"
        explorerHref={explorable ? `/explorer/tx/${hash}` : undefined}
      />
      <span data-role={role} hidden>
        {hash}
      </span>
    </div>
  );
}

function ValueRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={VALUE_ROW}>
      <span className={VALUE_LABEL}>{label}</span>
      <span className={VALUE_TEXT}>{children}</span>
    </div>
  );
}

export function SentResult({ state }: { state: ModuleSend }) {
  const card = useRef<HTMLDivElement>(null);
  const hash = state.sent?.hash;
  useEffect(() => {
    if (hash) card.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }, [hash]);
  return (
    <>
      {state.error && (
        <span data-role="send-error" hidden>
          {state.error}
        </span>
      )}
      {state.sent && (
        <div ref={card} data-role="sent" className="flex flex-col gap-section">
          <SurfaceRegion label="Result" title="Result">
            <ListGroup>
              <SurfaceHashRow label="Transaction" hash={state.sent.hash} role="hash" />
              <ValueRow label="Status">
                <span data-role="status">{state.sent.status}</span>
              </ValueRow>
              <ValueRow label="Confirmation">
                <span data-role="rung">{state.sent.rung}</span>
              </ValueRow>
            </ListGroup>
          </SurfaceRegion>
          <ul aria-label="Events" className="flex flex-col gap-section">
            {state.sent.events.map((event, index) => (
              <li key={`${event.event}-${index}`} data-event={event.event} className="flex flex-col gap-2">
                <p className={SECTION_TITLE}>{event.event}</p>
                <dl className={GROUP}>
                  {Object.entries(event.fields).map(([name, value]) => (
                    <div key={name} className={VALUE_ROW}>
                      <dt className={VALUE_LABEL}>{name}</dt>
                      <dd data-field={name} className={VALUE_TEXT}>
                        {formatField(value)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

export function buildOrError<T>(build: () => T): { value: T | null; error: string | null } {
  try {
    return { value: build(), error: null };
  } catch (cause) {
    return {
      value: null,
      error: cause instanceof Error && cause.message ? cause.message : 'the input is invalid',
    };
  }
}

/**
 * The error of one field, in words (R40): null while the field is empty or valid. `check` is the parser the
 * builder runs on that field.
 */
export function checkField(text: string, check: (text: string) => unknown): string | null {
  if (!text) return null;
  try {
    check(text);
    return null;
  } catch (cause) {
    return fieldWords(cause instanceof Error ? cause.message : '');
  }
}

/** Words for a build failure that names no field: the builder's own sentence, or the generic form wording. */
export function formWords(message: string): string {
  if (fieldWords(message) !== SURFACE_WORDS.failure.field) return SURFACE_WORDS.failure.form;
  return /^[A-Z][^]*\.$/u.test(message) ? message : SURFACE_WORDS.failure.form;
}

/** Amount field of a surface form: the kit's amount cell (K-9), typed, addressed by `name`. */
export function AmountField({
  label,
  name,
  value,
  onChange,
  error,
}: {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
}) {
  return <AmountCell label={label} name={name} value={value} onValueChange={onChange} error={error ?? undefined} />;
}

/** Build failure that names no field, under the form above the main button (R40); hidden when a field shows one. */
export function BuildError({ error, fieldShown = false }: { error: string | null; fieldShown?: boolean }) {
  if (!error || fieldShown) return null;
  return (
    <p
      data-role="build-error"
      className={cn('-mt-2 flex items-start gap-1.5 px-1 text-pax-danger', TYPE.footnote)}
    >
      <AlertCircle aria-hidden="true" className="mt-px size-icon-sm shrink-0" />
      <span className="min-w-0 break-words">{formWords(error)}</span>
    </p>
  );
}

/** Info box (6.41) carrying a role mark. */
export function SurfaceNotice({
  role,
  tone = 'info',
  children,
}: {
  role: string;
  tone?: 'info' | 'warning' | 'error';
  children: ReactNode;
}) {
  return (
    <Notice tone={tone} data-role={role}>
      {children}
    </Notice>
  );
}
