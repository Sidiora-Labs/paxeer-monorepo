'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { AlertTriangle, AtSign, Check, ChevronRight, Star } from 'lucide-react';
import {
  Button,
  ButtonPair,
  EmptyState,
  FactsCard,
  HashRow,
  IconDisc,
  ListGroup,
  Progress,
  Spinner,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import { PNS_TLD, REGISTRATION_DURATION_1Y, shortenAddr } from '@/lib/pns';
import { openExplorerPath } from '@/lib/security/navigation';
import { ROW_HAIRLINE, RowGroup } from '@/widgets/discover/RowGroup';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';
import { useNames, type NamesController } from './namesController';
import { cut, ErrorBox, NamesActions, useNamesOverlay } from './NamesParts';
import { ConfirmSheet, PrimaryNameReview } from './NamesSheets';
import type { PnsRegistrationIntent } from './pnsRegistration';
import { NAMES_WORDING as W } from './wording';

export function registrationFacts(intent: PnsRegistrationIntent | null) {
  const years = intent ? intent.duration / REGISTRATION_DURATION_1Y : null;
  return [
    { label: 'Name', value: intent ? `${intent.label}.${PNS_TLD}` : '—' },
    {
      label: 'Duration',
      value: years === null ? '—' : `${years} ${years === 1 ? 'year' : 'years'}`,
    },
    { label: 'Owner', value: intent ? shortenAddr(intent.account) : '—' },
  ];
}

type StepState = 'pending' | 'active' | 'done';

/** One phase of the registration: a row of the grouped step list; the running phase shows a spinner. */
function StepRow({
  index,
  state,
  title,
  sub,
  children,
}: {
  index: number;
  state: StepState;
  title: string;
  sub: string;
  children?: ReactNode;
}) {
  return (
    <li
      className="group/row flex min-h-row-tall items-stretch gap-3 pl-gutter"
      aria-current={state === 'active' ? 'step' : undefined}
      data-names-step={state}
    >
      <span
        className={cn(
          'mt-4 flex size-icon-32 shrink-0 items-center justify-center rounded-full text-footnote font-semibold',
          state === 'done'
            ? 'bg-pax-success-container text-pax-success'
            : state === 'active'
              ? 'bg-pax-control text-pax-primary'
              : 'bg-pax-control text-pax-tertiary'
        )}
      >
        {state === 'done' ? (
          <Check aria-hidden="true" className="size-chevron" />
        ) : state === 'active' ? (
          <Spinner size={16} label={`Step ${index} in progress`} />
        ) : (
          <span>{index}</span>
        )}
      </span>
      <span className={cn('min-w-0 flex-1 py-3 pr-gutter', ROW_HAIRLINE)}>
        <span
          className={cn(
            'block text-body font-semibold',
            state === 'pending' ? 'text-pax-tertiary' : 'text-pax-primary'
          )}
        >
          {title}
        </span>
        <span className="block text-footnote text-pax-secondary">{sub}</span>
        {children}
      </span>
    </li>
  );
}

/** Page `pns?page=register`: progress, success and failure of a registration. */
export function NamesProgressPage() {
  const names = useNames();
  // A start that waits on the signer has no intent yet but is in progress (the pending phase).
  const inProgress =
    !!names &&
    (!!names.registration.intent || names.registration.busy) &&
    names.regStep !== 'error' &&
    names.regStep !== 'done';
  // Shell gap: the pushed header has no disabled back; the back press is held while a registration runs.
  useShellHeader(
    { variant: 'pushed', title: 'Register', backDisabled: inProgress, onBack: () => inProgress },
    [inProgress]
  );
  if (!names) return <NoRegistration />;
  return <NamesProgress names={names} />;
}

/** Shown when no registration runs (or the flow's controller is not reachable from this page). */
function NoRegistration() {
  const shell = useShell();
  return (
    <div data-view="pns-register">
      <EmptyState
        icon="search"
        title="No registration in progress"
        subtitle="Search for a name to register it."
        action={{ label: 'Back to search', onClick: () => shell.pop() }}
      />
    </div>
  );
}

function NamesProgress({ names }: { names: NamesController }) {
  const shell = useShell();
  const confirm = useNamesOverlay('pns-confirm');
  const { registration, regStep, status, countdown } = names;
  const intent = registration.intent;
  const label = `${names.searchedLabel}.${PNS_TLD}`;
  const toasted = useRef(false);

  useEffect(() => {
    if (regStep !== 'done' || toasted.current) return;
    toasted.current = true;
    shell.toast({ title: 'Name registered', variant: 'success' });
  }, [regStep, shell]);

  useEffect(() => {
    if (registration.reviewing && !confirm.open) confirm.show();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registration.reviewing]);

  // Confirm pushes this page before the signer answers: while the start is busy the commit step shows as running.
  if (!intent && !registration.error && !registration.busy && !registration.reviewing)
    return <NoRegistration />;

  const leaveToSearch = () => {
    names.setTab('register');
    shell.pop();
  };

  if (registration.reviewing) {
    return (
      <div data-view="pns-register">
        <Hero tone="accent" title={W.reviewRegistration} sub={label} />
        <NamesActions>
          <ButtonPair>
            <Button variant="secondary" onClick={leaveToSearch}>
              Back to search
            </Button>
            <Button onClick={confirm.show}>{W.reviewRegistration}</Button>
          </ButtonPair>
        </NamesActions>
        <ConfirmSheet names={names} overlay={confirm} />
      </div>
    );
  }

  if (regStep === 'done') {
    return (
      <div data-view="pns-register" className="pb-48 desktop:pb-section">
        <PrimaryNameReview names={names} />
        <Hero tone="success" title="Name registered" sub={`${label} is now yours`} />
        <div className="mt-section px-gutter desktop:px-0">
          <FactsCard rows={registrationFacts(intent)} />
        </div>
        {names.successTxHash && (
          <ListGroup className="mt-4 px-gutter desktop:px-0">
            <HashRow
              label="Transaction hash"
              hash={names.successTxHash}
              display={cut(names.successTxHash, 6, 4)}
              copyLabel="Copy transaction hash"
            />
          </ListGroup>
        )}
        <RowGroup className="mt-4 px-gutter desktop:px-0" label="Next steps">
          <RowButton
            icon={<Star aria-hidden="true" />}
            title="Set as primary name"
            busy={names.actionLoading === 'primary'}
            disabled={!!names.actionLoading}
            onClick={async () => {
              if (await names.handleSetPrimary(label))
                shell.toast({ title: 'Primary name set', variant: 'success' });
            }}
          />
          <RowButton
            icon={<AtSign aria-hidden="true" />}
            title="My names"
            onClick={() => {
              names.finishRegistration();
              names.setTab('mynames');
              shell.pop();
            }}
          />
        </RowGroup>
        {names.actionError && (
          <ErrorBox className="mx-gutter mt-4 desktop:mx-0">{names.actionError}</ErrorBox>
        )}
        <NamesActions>
          <ButtonPair vertical>
            <Button
              size="block"
              onClick={() => {
                names.finishRegistration();
                shell.pop();
              }}
            >
              Done
            </Button>
            {names.successTxHash && (
              <Button
                size="block"
                variant="text"
                onClick={() => openExplorerPath(`/tx/${names.successTxHash}`)}
              >
                View on explorer
              </Button>
            )}
          </ButtonPair>
        </NamesActions>
      </div>
    );
  }

  if (regStep === 'error') {
    const restartable = status === 'expired' || status === 'reverted';
    const needsReview =
      restartable || !intent?.transactions.some((entry) => entry.kind === 'commit');
    return (
      <div data-view="pns-register" className="pb-40 desktop:pb-section">
        <Hero tone="danger" title="Registration failed" sub={label} />
        <ErrorBox className="mx-gutter mt-section desktop:mx-0" title="Registration failed">
          {names.regError}
        </ErrorBox>
        <NamesActions>
          <ButtonPair>
            <Button
              variant="secondary"
              onClick={() => {
                if (restartable) registration.acknowledge();
                leaveToSearch();
              }}
            >
              Back to search
            </Button>
            <Button
              disabled={registration.busy}
              onClick={() => {
                if (needsReview) {
                  if (restartable) registration.acknowledge();
                  registration.review();
                } else {
                  void registration.resume();
                }
              }}
            >
              Try again
            </Button>
          </ButtonPair>
        </NamesActions>
        <ConfirmSheet names={names} overlay={confirm} />
      </div>
    );
  }

  const waiting = regStep === 'waiting';
  const step = (index: number): StepState => {
    const order = { committing: 1, waiting: 2, registering: 3 } as const;
    const at = order[regStep as keyof typeof order] ?? 1;
    return index < at ? 'done' : index === at ? 'active' : 'pending';
  };
  const resumable = !!intent && !['done', 'expired', 'reverted'].includes(intent.status);

  return (
    <div data-view="pns-register" className="pb-40 desktop:pb-section">
      <Hero
        tone="accent"
        title={`Registering ${label}`}
        sub="Keep this page open or come back later. The wallet resumes on its own."
      />
      <ol
        className="mx-gutter mt-section overflow-hidden rounded-card bg-pax-card desktop:mx-0"
        aria-label="Registration steps"
      >
        <StepRow
          index={1}
          state={step(1)}
          title="Requesting name"
          sub="Sending commitment to the network"
        />
        <StepRow
          index={2}
          state={step(2)}
          title={waiting && countdown > 0 ? `Waiting ${countdown}s` : 'Commitment matured'}
          sub="Prevents front-running"
        >
          {waiting && countdown > 0 && (
            <Progress
              className="mt-2"
              label="Commitment age"
              value={Math.min(1, Math.max(0, 1 - countdown / 60))}
            />
          )}
        </StepRow>
        <StepRow
          index={3}
          state={step(3)}
          title="Completing registration"
          sub="Securing your name on-chain"
        />
      </ol>
      {resumable && (
        <NamesActions>
          <Button
            size="block"
            variant="secondary"
            disabled={registration.busy}
            onClick={() => void registration.resume()}
          >
            Resume registration
          </Button>
        </NamesActions>
      )}
    </div>
  );
}

function Hero({
  tone,
  title,
  sub,
}: {
  tone: 'accent' | 'success' | 'danger';
  title: string;
  sub: string;
}) {
  return (
    <div className="mt-section flex flex-col items-center px-gutter text-center">
      <IconDisc size={80} role={tone}>
        {tone === 'success' ? (
          <Check aria-hidden="true" className="size-10" />
        ) : tone === 'danger' ? (
          <AlertTriangle aria-hidden="true" className="size-10" />
        ) : (
          <AtSign aria-hidden="true" className="size-10" />
        )}
      </IconDisc>
      <h2 className="mt-5 text-title font-semibold text-pax-strong">{title}</h2>
      <p className="mt-2 max-w-copy-320 text-callout text-pax-secondary">{sub}</p>
    </div>
  );
}

/** An action row of a names row group: leading icon, label, chevron; hairline after the icon. */
function RowButton({
  icon,
  title,
  onClick,
  busy = false,
  disabled = false,
  danger = false,
}: {
  icon: ReactNode;
  title: string;
  onClick: () => void;
  busy?: boolean;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <li className="group/row">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled || busy}
        aria-busy={busy || undefined}
        className={cn(
          'flex min-h-row w-full items-center gap-3 pl-gutter text-left outline-none transition-colors duration-fast',
          'active:bg-pax-state-pressed desktop:hover:bg-pax-state-hover kbd:focus-visible:shadow-focus-inset',
          'disabled:cursor-not-allowed disabled:active:bg-transparent desktop:disabled:hover:bg-transparent'
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'shrink-0 [&_svg]:size-glyph',
            danger ? 'text-pax-danger' : 'text-pax-action-text'
          )}
        >
          {busy ? <Spinner size={20} /> : icon}
        </span>
        <span
          className={cn(
            'flex min-h-row min-w-0 flex-1 items-center gap-3 self-stretch pr-gutter',
            ROW_HAIRLINE
          )}
        >
          <span
            className={cn(
              'min-w-0 flex-1 truncate text-body',
              disabled && !busy
                ? 'text-pax-disabled'
                : danger
                  ? 'text-pax-danger'
                  : 'text-pax-primary'
            )}
          >
            {title}
          </span>
          <ChevronRight aria-hidden="true" className="size-chevron shrink-0 text-pax-tertiary" />
        </span>
      </button>
    </li>
  );
}

export { RowButton };
