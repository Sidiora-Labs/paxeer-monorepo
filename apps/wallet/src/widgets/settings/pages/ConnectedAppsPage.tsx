'use client';

import { useEffect, useRef, useState, type ComponentType } from 'react';
import { Button } from '@/components/ui';
import { CONNECTED_APPS_MESSAGES } from '@/lib/locale/connected-apps-messages';
import { useLocale } from '@/providers/LocaleProvider';
import { buildContentSecurityPolicy } from '@/lib/security/csp';
import { pwaNetworkEnv } from '@/pwa/config';
import { useConnect } from '@/wallet/connect/useConnect';
import { PairDapp } from '../PairDapp';
import { SettingsPageFrame, type SettingsPageProps } from './SettingsPageFrame';

export interface ConnectModule {
  useConnect(): ConnectedAppsRuntime;
}

const unavailable: ConnectedAppsRuntime = {
  enabled: false,
  loading: false,
  error: null,
  canPair: false,
  accounts: [],
  async refreshSessions() {
    throw new Error('App connections are unavailable');
  },
  async revokeSession() {
    throw new Error('App connections are unavailable');
  },
  async revokeAllSessions() {
    throw new Error('App connections are unavailable');
  },
};

export function ConnectedAppsPage({
  loadRuntime,
  ...props
}: SettingsPageProps & { loadRuntime?: () => Promise<ConnectModule> }) {
  return loadRuntime ? (
    <LoadedConnectedAppsPage {...props} loadRuntime={loadRuntime} />
  ) : (
    <RuntimeConnectedAppsPage {...props} />
  );
}

function RuntimeConnectedAppsPage(props: SettingsPageProps) {
  const connect = useConnect();
  return (
    <ConnectedAppsContent
      {...props}
      connect={{
        enabled: connect.enabled,
        loading: connect.connecting,
        error: connect.error,
        canPair: connect.token() !== null,
        accounts: connect.accounts.map(({ account, sessions }) => ({
          accountId: account.id,
          name: account.name,
          address: account.address,
          sessions: sessions.map((session) => ({
            ...session,
            peer: { ...session.peer, icons: session.peer.icons ?? [] },
          })),
        })),
        refreshSessions: connect.refreshSessions,
        revokeSession: connect.revoke,
        revokeAllSessions: connect.revokeAll,
      }}
    />
  );
}

function LoadedConnectedAppsPage({
  loadRuntime,
  ...props
}: SettingsPageProps & { loadRuntime: () => Promise<ConnectModule> }) {
  const [Page, setPage] = useState<ComponentType<SettingsPageProps> | null>(null);
  useEffect(() => {
    let active = true;
    setPage(null);
    void loadRuntime()
      .then(({ useConnect }) => {
        if (!active) return;
        function ConnectedPage(pageProps: SettingsPageProps) {
          return <ConnectedAppsContent {...pageProps} connect={useConnect()} />;
        }
        setPage(() => ConnectedPage);
      })
      .catch(() => {
        if (active) setPage(null);
      });
    return () => {
      active = false;
    };
  }, [loadRuntime]);
  return Page ? <Page {...props} /> : <ConnectedAppsContent {...props} connect={unavailable} />;
}

export function connectedAppsPolicy(nonce: string, source: Record<string, string | undefined>) {
  return buildContentSecurityPolicy(nonce, pwaNetworkEnv(source));
}

export interface ConnectedAppSession {
  topic: string;
  peer: { name: string; url: string; icons: readonly string[] };
  origin: string;
  origin_status: 'verified' | 'attested' | 'unverified';
  accounts: readonly string[];
  chains: readonly string[];
  methods: readonly string[];
  created_at: string;
  last_used_at: string | null;
  expires_at: string;
}

export interface ConnectedAppsRuntime {
  enabled: boolean;
  loading: boolean;
  error: unknown;
  canPair: boolean;
  accounts: readonly {
    accountId: string;
    name: string;
    address: string;
    sessions: readonly ConnectedAppSession[];
  }[];
  refreshSessions(): Promise<void>;
  revokeSession(accountId: string, topic: string): Promise<void>;
  revokeAllSessions(): Promise<void>;
}

export function ConnectedAppsContent({
  connect,
  showHeading,
  notify,
}: SettingsPageProps & { connect: ConnectedAppsRuntime }) {
  const { locale } = useLocale();
  const words = CONNECTED_APPS_MESSAGES[locale];
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const running = useRef(false);
  const count = connect.accounts.reduce((total, account) => total + account.sessions.length, 0);

  async function perform(action: () => Promise<void>, revoked = false) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFailure(false);
    try {
      await action();
      if (revoked) notify?.(words.revoked);
      setConfirmAll(false);
    } catch {
      setFailure(true);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  function date(value: string | null) {
    if (!value) return words.never;
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime())
      ? words.unknown
      : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(parsed);
  }

  return (
    <SettingsPageFrame title={words.title} showHeading={showHeading}>
      {!connect.enabled ? (
        <p role="status" className="text-sm text-pax-secondary">
          {words.unavailable}
        </p>
      ) : (
        <>
          <PairDapp disabled={!connect.canPair} />
          {!connect.canPair && <p className="text-sm text-pax-secondary">{words.signIn}</p>}
          <section
            aria-label={words.title}
            aria-busy={busy || connect.loading}
            className="flex flex-col gap-4"
          >
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                disabled={busy || connect.loading}
                onClick={() => void perform(() => connect.refreshSessions())}
              >
                {words.refresh}
              </Button>
              <Button
                variant="secondary"
                disabled={busy || connect.loading || count === 0}
                onClick={() => setConfirmAll(true)}
              >
                {words.revokeAll}
              </Button>
            </div>
            {confirmAll && (
              <div className="flex flex-col gap-3 rounded-16 bg-pax-raised-card p-4">
                <p>{words.confirmAll}</p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    disabled={busy}
                    onClick={() => void perform(() => connect.revokeAllSessions(), true)}
                  >
                    {words.confirmRevoke}
                  </Button>
                  <Button variant="text" disabled={busy} onClick={() => setConfirmAll(false)}>
                    {words.cancel}
                  </Button>
                </div>
              </div>
            )}
            {(failure || Boolean(connect.error)) && (
              <p role="alert" className="text-sm text-pax-danger">
                {words.failed}
              </p>
            )}
            {connect.loading && <p role="status">{words.loading}</p>}
            {!connect.loading && !connect.error && count === 0 && (
              <p className="text-sm text-pax-secondary">{words.empty}</p>
            )}
            {connect.accounts.map((account) => (
              <div key={account.accountId} className="flex flex-col gap-3">
                {account.sessions.map((session) => (
                  <article
                    key={session.topic}
                    data-connected-app={session.topic}
                    className="min-w-0 rounded-16 bg-pax-raised-card p-4"
                  >
                    <h3 className="break-words text-pax-primary">{session.peer.name}</h3>
                    <dl className="my-3 grid min-w-0 grid-cols-1 gap-2 text-sm sm:grid-cols-[auto_1fr]">
                      <dt className="text-pax-secondary">{words.origin}</dt>
                      <dd className="break-all" dir="ltr">
                        {session.origin}
                      </dd>
                      <dt className="text-pax-secondary">{words.status}</dt>
                      <dd>{words[session.origin_status]}</dd>
                      <dt className="text-pax-secondary">{words.account}</dt>
                      <dd className="min-w-0">
                        <span>{account.name}</span>
                        <div className="break-all" dir="ltr">
                          {account.address}
                        </div>
                      </dd>
                      <dt className="text-pax-secondary">{words.methods}</dt>
                      <dd className="break-all" dir="ltr">
                        {session.methods.join(', ')}
                      </dd>
                      <dt className="text-pax-secondary">{words.connected}</dt>
                      <dd>
                        <time dateTime={session.created_at}>{date(session.created_at)}</time>
                      </dd>
                      <dt className="text-pax-secondary">{words.lastUsed}</dt>
                      <dd>
                        {session.last_used_at ? (
                          <time dateTime={session.last_used_at}>{date(session.last_used_at)}</time>
                        ) : (
                          words.never
                        )}
                      </dd>
                    </dl>
                    <Button
                      variant="secondary"
                      disabled={busy || connect.loading}
                      aria-label={`${words.revoke}: ${session.peer.name} (${account.name})`}
                      onClick={() =>
                        void perform(
                          () => connect.revokeSession(account.accountId, session.topic),
                          true
                        )
                      }
                    >
                      {words.revoke}
                    </Button>
                  </article>
                ))}
              </div>
            ))}
          </section>
        </>
      )}
    </SettingsPageFrame>
  );
}
