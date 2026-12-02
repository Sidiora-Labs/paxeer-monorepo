'use client';

import { useEffect, useRef } from 'react';
import { RefreshCw } from 'lucide-react';
import {
  Badge,
  Button,
  EmptyState,
  FactsCard,
  FieldStatus,
  Notice,
  RegionState,
  SegmentedControl,
  TextField,
} from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatExpiry, formatPaxPrice, isValidLabel, PNS_TLD, type PNSDomain } from '@/lib/pns';
import { GroupRow, RowGroup } from '@/widgets/discover/RowGroup';
import { ShellPinnedActions } from '@/widgets/shell/ShellPinnedActions';
import { useShell } from '@/widgets/shell/useShell';
import { DURATIONS, labelOf, type NamesController, type NamesTab } from './namesController';
import { NameAvatar, NameRowSkeleton, SectionTitle, useNamesOverlay } from './NamesParts';
import { ConfirmSheet } from './NamesSheets';
import { NAMES_WORDING as W } from './wording';

const TABS: readonly { value: NamesTab; label: string }[] = [
  { value: 'register', label: 'Register' },
  { value: 'mynames', label: 'My names' },
];

/** Opens the detail page of a name (`page=name/<label>`). */
export function useOpenName(names: NamesController) {
  const shell = useShell();
  return (name: string) => {
    void names.openDetail(name);
    shell.push({ name: 'pns', page: `name/${labelOf(name)}` });
  };
}

/**
 * Root of the pushed page `pns`: the Register and My names choice under the page heading (the shell draws the
 * heading: the bar title on the phone, the page h1 on the desktop). On the desktop the content is a 480 column.
 */
export function NamesMain({
  names,
  focusSearch,
}: {
  names: NamesController;
  focusSearch: boolean;
}) {
  return (
    <div data-view="pns" className="pb-6 desktop:pb-section">
      <div className="mt-2 px-gutter desktop:mt-0 desktop:px-0" data-names-tabs="">
        <SegmentedControl
          label="Name service"
          value={names.tab}
          options={TABS}
          onChange={names.setTab}
        />
      </div>
      {names.tab === 'register' ? (
        <RegisterTab names={names} focusSearch={focusSearch} />
      ) : (
        <MyNamesTab names={names} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Register */

/** What the main button says: the name it registers, or what is missing (never a bare "Register"). */
function registerLabel(names: NamesController, valid: boolean): string {
  const { search, registration, query } = names;
  const result = search.result;
  if (!query) return 'Enter a name';
  if (!valid) return 'Enter a valid name';
  if (search.error) return 'Search failed';
  if (search.searching || !result) return 'Checking…';
  if (!result.available) return 'Name is taken';
  if (!names.account) return 'Sign in to register';
  if (!names.onNameNetwork || !registration.enabled) return 'Switch to the Paxeer network';
  if (registration.intent) return 'Registration in progress';
  return `Register ${result.label}.${PNS_TLD}`;
}

function RegisterTab({ names, focusSearch }: { names: NamesController; focusSearch: boolean }) {
  const shell = useShell();
  const field = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusSearch) field.current?.querySelector('input')?.focus();
  }, [focusSearch]);
  const openName = useOpenName(names);
  const confirm = useNamesOverlay('pns-confirm');
  const { search, registration, query } = names;
  const result = search.result;
  const valid = isValidLabel(query);
  const intent = registration.intent;
  const resultLabel = result?.label ?? '';
  const price = result?.available ? result.price : null;

  const registerDisabled =
    !price ||
    !names.account ||
    !registration.enabled ||
    !!intent ||
    registration.busy ||
    search.searching;
  const footnote = !names.account
    ? 'Sign in to register a name.'
    : !names.onNameNetwork
      ? 'Registration is available on the Paxeer network.'
      : undefined;

  const action = (
    <Button size="block" data-names-register="" disabled={registerDisabled} onClick={confirm.show}>
      {registerLabel(names, valid)}
    </Button>
  );

  return (
    <div className="pb-40 desktop:pb-0">
      <div className="mt-section px-gutter desktop:px-0">
        <h2 className="text-title font-semibold text-pax-strong">Find a name</h2>
        <p className="mt-1 text-subhead text-pax-secondary">
          A .{PNS_TLD} name stands for your address. Lowercase letters, numbers and hyphens.
        </p>
      </div>

      {intent && (
        <IntentNotice names={names} onOpen={() => shell.push({ name: 'pns', page: 'register' })} />
      )}

      <div ref={field} className="mt-4 px-gutter desktop:px-0">
        <TextField
          id="pns-search"
          autoFocus={focusSearch}
          label="Name"
          placeholder="Search for a name"
          value={query}
          onChange={(event) => names.setQuery(event.target.value)}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
          trailing={<span className="text-body text-pax-tertiary">.{PNS_TLD}</span>}
        />
        <div className="mt-2 min-h-6" aria-live="polite" data-names-availability="">
          {query && !valid ? (
            <FieldStatus state="danger">
              Use 3 to 64 lowercase letters, numbers or hyphens
            </FieldStatus>
          ) : search.error ? (
            <FieldStatus state="danger" action={{ label: 'Try again', onClick: names.retrySearch }}>
              The name service could not be reached
            </FieldStatus>
          ) : valid && (search.searching || !result) ? (
            <FieldStatus state="checking">
              Checking {query}.{PNS_TLD}…
            </FieldStatus>
          ) : result?.available ? (
            <FieldStatus state="success">
              {resultLabel}.{PNS_TLD} is available
            </FieldStatus>
          ) : result ? (
            <FieldStatus state="danger">
              {resultLabel}.{PNS_TLD} is taken
            </FieldStatus>
          ) : null}
        </div>
      </div>

      {result && !result.available && !search.searching && (
        <RowGroup className="mt-4 px-gutter desktop:px-0" label="Taken name">
          <GroupRow
            media={<NameAvatar name={`${resultLabel}.${PNS_TLD}`} />}
            title={`${resultLabel}.${PNS_TLD}`}
            sub="See who holds it and when it expires"
            chevron
            onClick={() => openName(`${resultLabel}.${PNS_TLD}`)}
          />
        </RowGroup>
      )}

      <SectionTitle className="mt-section">Duration</SectionTitle>
      <div className="mt-2 px-gutter desktop:px-0">
        <SegmentedControl
          label="Registration duration"
          value={names.duration.value}
          options={DURATIONS}
          onChange={(value) =>
            names.setDuration(DURATIONS.find((entry) => entry.value === value) ?? DURATIONS[0])
          }
        />
      </div>

      {price && (
        <>
          <div className="mt-section px-gutter desktop:px-0">
            <FactsCard
              rows={[
                { label: 'Name', value: `${resultLabel}.${PNS_TLD}` },
                { label: 'Duration', value: names.duration.label },
                { label: 'Base price', value: `${formatPaxPrice(price.base)} PAX` },
                ...(price.premium > 0n
                  ? [
                      {
                        label: 'Premium',
                        value: `${formatPaxPrice(price.premium)} PAX`,
                        tone: 'warning' as const,
                      },
                    ]
                  : []),
                { label: 'Total', value: `${formatPaxPrice(price.total)} PAX`, emphasis: true },
              ]}
            />
          </div>
          <p className="mt-2 px-gutter text-footnote text-pax-tertiary desktop:px-0">
            You sign twice, about 60 seconds apart, so nobody can take the name in between.
          </p>
        </>
      )}

      {/* Phone: the main button is pinned above the tab bar. Desktop: it ends the form. */}
      {shell.interface === 'desktop' ? (
        <div className="mt-section">
          {action}
          {footnote && <p className="mt-2 text-footnote text-pax-tertiary">{footnote}</p>}
        </div>
      ) : (
        <ShellPinnedActions footnote={footnote}>{action}</ShellPinnedActions>
      )}

      <ConfirmSheet names={names} overlay={confirm} />
    </div>
  );
}

function IntentNotice({ names, onOpen }: { names: NamesController; onOpen: () => void }) {
  const label = `${names.searchedLabel}.${PNS_TLD}`;
  const className = 'mx-gutter mt-4 desktop:mx-0';
  if (names.regStep === 'error') {
    return (
      <Notice
        tone="error"
        title="Registration failed"
        action={{ label: 'View', onClick: onOpen }}
        className={className}
      >
        {names.regError}
      </Notice>
    );
  }
  if (names.regStep === 'done') {
    return (
      <Notice tone="info" action={{ label: 'View', onClick: onOpen }} className={className}>
        {label} is registered
      </Notice>
    );
  }
  return (
    <Notice tone="info" action={{ label: 'Resume', onClick: onOpen }} className={className}>
      Registering {label}
    </Notice>
  );
}

/* ------------------------------------------------------------------ My names */

function expiryLine(domain: PNSDomain): { text: string; danger: boolean } {
  if (!domain.expiry_date) return { text: 'No expiry', danger: false };
  const text = formatExpiry(domain.expiry_date);
  if (text === 'Expired') return { text: 'Expired', danger: true };
  return { text: `Expires in ${text}`, danger: false };
}

function MyNamesTab({ names }: { names: NamesController }) {
  const openName = useOpenName(names);
  const { ownedDomains, primaryDomain, loadingOwned, ownedLoaded } = names;

  if (!names.account) {
    return (
      <EmptyState
        icon="wallet"
        title="No account"
        subtitle="Sign in to see the names of your address."
      />
    );
  }

  if (names.ownedError) {
    return (
      <div
        className="mx-gutter mt-section rounded-card bg-pax-card desktop:mx-0"
        data-names-mine=""
      >
        <RegionState
          kind="unavailable"
          source={W.source}
          onRetry={() => void names.loadMyNames()}
          retrying={loadingOwned}
        >
          {W.ownedFailed}
        </RegionState>
      </div>
    );
  }

  if (loadingOwned && !ownedLoaded) {
    return (
      <div
        className="mx-gutter mt-section overflow-hidden rounded-card bg-pax-card desktop:mx-0"
        aria-busy="true"
        aria-label="Loading your names"
      >
        <NameRowSkeleton />
        <NameRowSkeleton />
        <NameRowSkeleton />
      </div>
    );
  }

  const refresh = (
    <div className="mt-4 flex justify-center">
      <Button
        variant="text"
        size="compact"
        loading={loadingOwned}
        leading={<RefreshCw aria-hidden="true" />}
        onClick={() => void names.loadMyNames()}
      >
        Refresh
      </Button>
    </div>
  );

  if (!ownedDomains.length && !primaryDomain) {
    return (
      <>
        <EmptyState
          icon="search"
          title="No names yet"
          subtitle={`Register a .${PNS_TLD} name to use it as your address.`}
          action={{ label: 'Find a name', onClick: () => names.setTab('register') }}
        />
        {refresh}
      </>
    );
  }

  return (
    <div className="mt-section" data-names-mine="">
      {primaryDomain && (
        <RowGroup title="Primary name" className="px-gutter desktop:px-0">
          <GroupRow
            media={<NameAvatar name={primaryDomain.name} />}
            title={primaryDomain.name}
            titleClassName="font-semibold"
            sub="Shown for your address"
            label={`Primary name ${primaryDomain.name}`}
            chevron
            onClick={() => openName(primaryDomain.name)}
          />
        </RowGroup>
      )}

      {ownedDomains.length > 0 && (
        <RowGroup
          title="Your names"
          className={cn('px-gutter desktop:px-0', primaryDomain && 'mt-section')}
        >
          {ownedDomains.map((domain) => {
            const expiry = expiryLine(domain);
            const primary = primaryDomain?.name === domain.name;
            return (
              <GroupRow
                key={domain.id || domain.name}
                media={<NameAvatar name={domain.name} />}
                title={
                  <span className="flex items-center gap-2">
                    <span className="truncate font-semibold">{domain.name}</span>
                    {primary && <Badge>Primary</Badge>}
                  </span>
                }
                sub={
                  <span className={expiry.danger ? 'text-pax-danger' : undefined}>
                    {expiry.text}
                  </span>
                }
                chevron
                onClick={() => openName(domain.name)}
              />
            );
          })}
        </RowGroup>
      )}
      {refresh}
    </div>
  );
}
