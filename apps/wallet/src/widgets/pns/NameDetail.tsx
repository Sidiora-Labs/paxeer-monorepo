'use client';

import { useEffect, useRef } from 'react';
import { ArrowLeftRight, Clock, ExternalLink, Globe, Star } from 'lucide-react';
import {
  Badge,
  CopyButton,
  EmptyState,
  FactsCard,
  RegionState,
  Skeleton,
  type FactRow,
} from '@/components/ui';
import { formatExpiry, PNS_TLD, websiteUrl, type PNSDetailedDomain } from '@/lib/pns';
import { openExternalUrl } from '@/lib/security/navigation';
import type { ShellRoute } from '@/domains/shell';
import { RowGroup } from '@/widgets/discover/RowGroup';
import { TwoColumn } from '@/widgets/shell/desktop/TwoColumn';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';
import { useNames, type NamesController } from './namesController';
import { cut, ErrorBox, NameAvatar, useNamesOverlay } from './NamesParts';
import { RowButton } from './NamesProgress';
import { PrimaryNameReview, RenewSheet, TransferSheet, WebsiteSheet } from './NamesSheets';
import { NAMES_WORDING as W } from './wording';

const DAY = 86_400_000;

function routeLabel(route: ShellRoute): string {
  const page = (route as { page?: string }).page ?? '';
  return page.startsWith('name/') ? page.slice('name/'.length) : '';
}

/** Page `pns?page=name/<label>`: the facts of a name and, for its owner, its actions. */
export function NameDetailPage({ route }: { route: ShellRoute }) {
  const names = useNames();
  const label = routeLabel(route);
  const fullName = `${label}.${PNS_TLD}`;
  // The last record of this name stays on screen while it is read again (after a renewal).
  const shown = useRef<PNSDetailedDomain | null>(null);
  if (names?.detailDomain && names.detailDomain.name === fullName)
    shown.current = names.detailDomain;
  const reading = !names || names.loadingDetail || names.detailRequest !== fullName;
  const loading = reading && shown.current?.name !== fullName;
  useShellHeader({ variant: 'pushed', title: loading ? 'Loading…' : fullName }, [
    loading,
    fullName,
  ]);

  // A cold link or a reload: read the name this page names.
  const request = names?.detailRequest;
  const openDetail = names?.openDetail;
  useEffect(() => {
    if (!openDetail || !label || request === fullName) return;
    void openDetail(fullName);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per name and controller
  }, [label, fullName, !!openDetail]);

  if (!names || loading) return <DetailSkeleton />;
  return (
    <NameDetail names={names} label={label} domain={reading ? shown.current : names.detailDomain} />
  );
}

function DetailSkeleton() {
  return (
    <div
      data-view="pns-name"
      aria-busy="true"
      aria-label="Loading name"
      className="px-gutter pt-section desktop:px-0 desktop:pt-0"
    >
      <div className="flex flex-col items-center">
        <Skeleton className="size-empty-disc rounded-full" />
        <Skeleton className="mt-4 h-6 w-40 rounded-full" />
      </div>
      <Skeleton className="mt-section h-56 w-full rounded-card" />
    </div>
  );
}

function Copyable({ value, label }: { value: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span title={value}>{cut(value, 6, 4)}</span>
      <CopyButton value={value} label={label} glyph={16} />
    </span>
  );
}

function NameDetail({
  names,
  label,
  domain,
}: {
  names: NamesController;
  label: string;
  domain: PNSDetailedDomain | null;
}) {
  const shell = useShell();
  const renew = useNamesOverlay('pns-renew');
  const website = useNamesOverlay('pns-website');
  const transfer = useNamesOverlay('pns-transfer');
  const d = domain;

  if (names.detailError) {
    return (
      <div data-view="pns-name" className="px-gutter pt-section desktop:px-0 desktop:pt-0">
        <div className="rounded-card bg-pax-card">
          <RegionState
            kind="unavailable"
            source={W.source}
            onRetry={() => void names.openDetail(`${label}.${PNS_TLD}`)}
          >
            {W.detailFailed}
          </RegionState>
        </div>
      </div>
    );
  }

  if (!d) {
    return (
      <div data-view="pns-name">
        <EmptyState
          icon="search"
          title={W.notFound}
          subtitle={W.noOwner(`${label}.${PNS_TLD}`)}
          action={{
            label: W.registerIt,
            onClick: () => {
              names.setQuery(label);
              names.setTab('register');
              shell.pop();
            },
          }}
        />
      </div>
    );
  }

  const isPrimary = names.primaryDomain?.name === d.name;
  const isOwner = names.isOwner(d);
  const siteUrl = websiteUrl(label);
  const expiryTime = d.expiry_date ? new Date(d.expiry_date).getTime() : NaN;
  const expiryLeft = expiryTime - Date.now();
  const expiryTone: FactRow['tone'] = Number.isFinite(expiryTime)
    ? expiryLeft < 0
      ? 'danger'
      : expiryLeft < 30 * DAY
        ? 'warning'
        : undefined
    : undefined;

  const rows: FactRow[] = [
    {
      label: 'Owner',
      value: d.owner?.hash ? <Copyable value={d.owner.hash} label="Copy owner address" /> : '—',
    },
    {
      label: 'Resolves to',
      value: d.resolved_address?.hash ? (
        <Copyable value={d.resolved_address.hash} label="Copy resolved address" />
      ) : (
        '—'
      ),
    },
    {
      label: 'Registered',
      value: d.registration_date ? new Date(d.registration_date).toLocaleDateString() : '—',
    },
    { label: 'Expires', value: formatExpiry(d.expiry_date), tone: expiryTone },
  ];
  if (d.resolver_address?.hash)
    rows.push({ label: 'Resolver', value: cut(d.resolver_address.hash, 6, 4) });
  if (names.websiteRecord && !names.websiteError) {
    const digest = names.websiteRecord.digest;
    rows.push({
      label: 'Website',
      value: siteUrl ? (
        <button
          type="button"
          onClick={() => openExternalUrl(siteUrl)}
          title={digest}
          aria-label={`Open website ${cut(digest, 10, 8)}`}
          className="inline-flex items-center gap-1 text-pax-action-text"
        >
          {cut(digest, 10, 8)}
          <ExternalLink aria-hidden="true" className="size-chevron" />
        </button>
      ) : (
        <span title={digest}>{cut(digest, 10, 8)}</span>
      ),
    });
  } else {
    rows.push({ label: 'Website', value: '—' });
  }

  const busy = names.actionLoading;
  const desktop = shell.interface === 'desktop';

  const facts = (
    <>
      <section className="px-gutter desktop:px-0" aria-label="Name facts">
        <FactsCard rows={rows} />
        {names.websiteError && (
          <RegionState kind="unavailable" source={W.source} onRetry={names.retryWebsite}>
            {W.websiteReadFailed}
          </RegionState>
        )}
      </section>
    </>
  );

  const actions = (
    <>
      {isOwner && (
        <RowGroup
          className="px-gutter desktop:px-0"
          title={desktop ? 'Actions' : undefined}
          label="Name actions"
        >
          {!isPrimary && (
            <RowButton
              icon={<Star />}
              title="Set as primary name"
              busy={busy === 'primary'}
              disabled={!!busy}
              onClick={async () => {
                if (await names.handleSetPrimary(d.name))
                  shell.toast({ title: 'Primary name set', variant: 'success' });
              }}
            />
          )}
          <RowButton
            icon={<Clock />}
            title="Renew for 1 year"
            busy={busy === 'renew'}
            disabled={!!busy}
            onClick={renew.show}
          />
          <RowButton
            icon={<Globe />}
            title="Set website"
            busy={busy === 'website'}
            disabled={!!busy}
            onClick={website.show}
          />
          <RowButton
            icon={<ArrowLeftRight />}
            title="Transfer"
            danger
            busy={busy === 'transfer'}
            disabled={!!busy}
            onClick={transfer.show}
          />
        </RowGroup>
      )}
      {names.actionError && (
        <ErrorBox className="mx-gutter mt-4 desktop:mx-0">{names.actionError}</ErrorBox>
      )}
    </>
  );

  return (
    <div data-view="pns-name" className="pb-10 desktop:pb-section">
      <div className="mt-section flex flex-col items-center px-gutter text-center desktop:mb-section desktop:mt-0 desktop:flex-row desktop:gap-4 desktop:px-0 desktop:text-left">
        <NameAvatar name={d.name} size={64} />
        <div className="min-w-0">
          {/* Desktop: the page heading above already names it. */}
          <h1 className="mt-4 break-all text-title font-semibold text-pax-strong desktop:hidden">
            {d.name}
          </h1>
          {isPrimary && <Badge className="mt-2 desktop:mt-0">Primary</Badge>}
        </div>
      </div>

      {desktop ? (
        <TwoColumn main={facts} side={actions} sideWidth={396} gap={32} />
      ) : (
        <>
          <div className="mt-section">{facts}</div>
          {(isOwner || names.actionError) && <div className="mt-section">{actions}</div>}
        </>
      )}

      <PrimaryNameReview names={names} />
      <RenewSheet names={names} overlay={renew} label={label} expiry={d.expiry_date} />
      <WebsiteSheet names={names} overlay={website} />
      <TransferSheet
        names={names}
        overlay={transfer}
        label={label}
        onTransferred={() => shell.pop()}
      />
    </div>
  );
}
