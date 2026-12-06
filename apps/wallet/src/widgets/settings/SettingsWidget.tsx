'use client';

/**
 * The Settings root: the profile row, the grouped rows that push each page, Sign out and
 * the chain footnote; while a query is entered, the search results replace the groups.
 */
import { useRef, useState, type ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { ActionSheet, ListRow, Notice } from '@/components/ui';
import { AlertDialog } from '@/components/ui/overlay';
import { useInterface } from '@/theme/interface';
import { SettingsSplit, type SettingsSection } from '@/widgets/shell/desktop/SettingsSplit';
import { useActiveNetwork } from '@/components/NetworkSwitcher';
import type { CustodyMode } from '@/domains/shell';
import { PAXEER_CONFIG } from '@/lib/constants';
import { AGENT_WALLETS_MESSAGES } from '@/lib/locale/agent-wallets-messages';
import { CONNECTED_APPS_MESSAGES } from '@/lib/locale/connected-apps-messages';
import {
  contactsRepository,
  preferencesRepository,
  recentRecipientsRepository,
} from '@/platform/storage/repositories';
import { useLocale } from '@/providers/LocaleProvider';
import { useWalletState } from '@/providers/WalletProvider';
import { useWallet } from '@/wallet/WalletProvider';
import { useTheme, useThemeAccount } from '@/theme/ThemeProvider';
import { KitAvatar } from '@/widgets/shell/kit';
import { useSecurityWording } from '@/widgets/security/wording';
import { AccountSub } from '@/widgets/accounts/AccountsSheet';
import { useAccountFacts, useSignOut } from '@/widgets/accounts/accountFacts';
import { useAccountsPalette } from '@/widgets/accounts/palette';
import { SettingsGroup, themeName } from './SettingsGroup';
import { APP_VERSION } from './pages/AboutPage';
import { SettingsSearch } from './SettingsSearch';
import type { SettingsIndexEntry, SettingsIcon } from './settingsIndex';
import { SettingsGlyph } from './settingsIcons';
import { settingsWording } from './wording';

export interface SettingsWidgetProps {
  /** The debounced search query; empty shows the idle root. */
  query?: string;
  /** Whether a Settings page is registered (pages of later parts appear once they are). */
  hasPage?(slug: string): boolean;
  /** Pushes a Settings page (`page=<slug>`); `account` is Account details. */
  onOpenPage?(slug: string): void;
  onOpenAgentWallets?(): void;
  notify?(text: string): void;
  /** A search result was chosen. */
  onSelectResult?(entry: SettingsIndexEntry): void;
  /** Changes when the root becomes visible again, so stored values are read afresh. */
  refreshKey?: number;
  /** Desktop: the slug of the open pane (its first segment), or null. */
  currentPage?: string | null;
  /** Desktop: a section of the list was chosen. */
  onSelectSection?(slug: string): void;
}

function SettingsNavRow({
  label,
  icon,
  value,
  slug,
  disabled,
  onOpenPage,
}: {
  label: string;
  icon: SettingsIcon;
  value?: ReactNode;
  slug: string;
  disabled?: boolean;
  onOpenPage?(slug: string): void;
}) {
  return (
    <div data-settings-row={slug}>
      <ListRow
        title={label}
        icon={<SettingsGlyph name={icon} />}
        value={value}
        disabled={disabled}
        onClick={() => onOpenPage?.(slug)}
      />
    </div>
  );
}

export function SettingsWidget({
  query = '',
  hasPage = () => true,
  onOpenPage,
  onSelectResult,
  onOpenAgentWallets,
  currentPage = null,
  onSelectSection,
  notify,
}: SettingsWidgetProps) {
  const { ready, activeAccount } = useWalletState();
  const { t, locale } = useLocale();
  const wording = settingsWording(locale);
  const facts = useAccountFacts();
  const { selection } = useTheme();
  const network = useActiveNetwork();
  const { signOut, busy, error } = useSignOut();
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const signingOut = useRef(false);
  const confirm = async () => {
    if (signingOut.current) return;
    signingOut.current = true;
    setConfirmSignOut(false);
    try {
      await signOut();
      // Embedded sign-out clears logout records in useSignOut only when it succeeds.
      if (facts.mode !== 'embedded') recentRecipientsRepository.remove();
    } finally {
      signingOut.current = false;
    }
  };
  const { embeddedLock, lockLocal, lockEmbedded } = useWallet();
  const securityWording = useSecurityWording();
  const desktop = useInterface() === 'desktop';
  useAccountsPalette({
    address: facts.address,
    name: facts.name,
    copyAddress: t.settings.copyAddress,
    copied: t.settings.addressCopied,
  });
  useThemeAccount(ready ? (activeAccount?.address ?? null) : undefined);

  if (query) {
    return (
      <SettingsSearch
        query={query}
        mode={facts.mode as CustodyMode | null}
        developerMode={preferencesRepository.read().developerMode}
        hasPage={hasPage}
        noResultsTitle={t.settings.searchNoMatch}
        labels={{
          results: t.settings.searchResults,
          one: t.settings.searchOne,
          many: t.settings.searchMany,
        }}
        onSelect={(entry) => onSelectResult?.(entry)}
      />
    );
  }

  const preferences = preferencesRepository.read();
  const contacts = contactsRepository.read().length;
  const showSecurity = hasPage('security');
  // A trailing value names its subject. Self-custody: "PIN"; managed with a device lock:
  // "Device lock on"; managed without one and a browser wallet: no value.
  const securityValue =
    facts.mode === 'local'
      ? 'PIN'
      : facts.mode === 'embedded' && embeddedLock
        ? t.settings.deviceLockOn
        : undefined;

  const profile = (
    <SettingsGroup>
      {ready ? (
        <div data-settings-row="account">
          <ListRow
            size={80}
            label={t.settings.accountDetailsFor.replace('{name}', facts.name)}
            leading={<KitAvatar src={facts.avatarSrc} name={facts.name} size={40} />}
            // The 240 desktop column keeps the name on one line (an e-mail is elided).
            title={desktop ? <span className="block truncate">{facts.name}</span> : facts.name}
            // The section column shows the short address alone (the kind is in Account details); the
            // phone row keeps the kind and wraps rather than cutting a word.
            sub={
              desktop ? (
                <AccountSub address={facts.address} />
              ) : (
                <AccountSub
                  address={facts.address}
                  custody={facts.mode === 'embedded' ? t.settings.managedCustody : facts.custody}
                />
              )
            }
            disabled={busy}
            onClick={() => onOpenPage?.('account')}
          />
        </div>
      ) : (
        <div
          aria-hidden="true"
          data-settings-profile-loading=""
          className="flex min-h-20 items-center gap-3 bg-pax-card px-4"
        >
          <span className="size-10 shrink-0 rounded-full bg-[var(--color-overlay-shimmer-strong)]" />
          <span className="flex flex-1 flex-col gap-2">
            <span className="h-3 w-36 rounded-full bg-[var(--color-overlay-shimmer-strong)]" />
            <span className="h-3 w-24 rounded-full bg-[var(--color-overlay-shimmer-strong)]" />
          </span>
        </div>
      )}
    </SettingsGroup>
  );

  const lockGroup =
    facts.mode === 'local' || (facts.mode === 'embedded' && embeddedLock) ? (
      <SettingsGroup>
        <div data-settings-row="lock-now">
          <ListRow
            kind="action"
            title={securityWording.lockNow}
            icon={<Lock aria-hidden="true" />}
            onClick={() => {
              if (facts.mode === 'local') lockLocal();
              else lockEmbedded();
              notify?.(securityWording.toastLocked);
            }}
          />
        </div>
      </SettingsGroup>
    ) : null;

  const signOutGroup = (
    <>
      <SettingsGroup
        footnote={
          <span className="block text-center">
            {t.settings.chainFootnote.replace('{id}', String(PAXEER_CONFIG.chainId))}
          </span>
        }
      >
        <div data-settings-row="sign-out">
          <ListRow
            kind="action"
            title={t.settings.signOut}
            sub={t.settings.signOutSubtitle}
            icon={<SettingsGlyph name="logout" />}
            loading={busy}
            disabled={busy}
            onClick={() => setConfirmSignOut(true)}
          />
        </div>
      </SettingsGroup>
      {desktop ? (
        <AlertDialog
          open={confirmSignOut}
          onClose={() => setConfirmSignOut(false)}
          title={wording.signOutConfirm}
          cancelLabel={t.common.cancel}
          actionLabel={t.settings.signOut}
          tone="destructive"
          busy={busy}
          onAction={() => void confirm()}
        >
          {t.settings.signOutSubtitle}
        </AlertDialog>
      ) : (
        <ActionSheet
          open={confirmSignOut}
          onClose={() => setConfirmSignOut(false)}
          title={wording.signOutConfirm}
          message={t.settings.signOutSubtitle}
          cancelLabel={t.common.cancel}
          actions={[
            { label: t.settings.signOut, destructive: true, onSelect: () => void confirm() },
          ]}
        />
      )}
    </>
  );

  const appRows = (
    <SettingsGroup>
      <SettingsNavRow
        label={CONNECTED_APPS_MESSAGES[locale].title}
        icon="network"
        slug="connected-apps"
        disabled={busy}
        onOpenPage={desktop ? onSelectSection : onOpenPage}
      />
      <SettingsNavRow
        label={AGENT_WALLETS_MESSAGES[locale].title}
        icon="people"
        slug="agent-wallets"
        disabled={busy}
        onOpenPage={() => onOpenAgentWallets?.()}
      />
    </SettingsGroup>
  );

  if (desktop) {
    // The list column of the split: the profile, the sections (each opens its pane), Sign out.
    const sections: SettingsSection[] = [
      {
        page: 'preferences',
        label: t.settings.displayPreferences,
        icon: <SettingsGlyph name="sliders" />,
      },
      { page: 'appearance', label: t.settings.appearance, icon: <SettingsGlyph name="palette" /> },
      {
        page: 'notifications',
        label: t.settings.notifications,
        icon: <SettingsGlyph name="bell" />,
      },
      ...(showSecurity
        ? [
            {
              page: 'security',
              label: t.settings.securityPrivacy,
              icon: <SettingsGlyph name="shield" />,
            },
          ]
        : []),
      { page: 'network', label: t.settings.networkRpc, icon: <SettingsGlyph name="network" /> },
      { page: 'contacts', label: t.nav.contacts, icon: <SettingsGlyph name="people" /> },
      { page: 'advanced', label: t.settings.advanced, icon: <SettingsGlyph name="code" /> },
      { page: 'about', label: t.settings.about, icon: <SettingsGlyph name="info" /> },
    ].filter((section) => hasPage(section.page));
    return (
      <div data-settings-root="" aria-busy={busy || undefined} className="flex flex-col gap-6">
        {profile}
        <SettingsSplit
          sections={sections}
          current={currentPage}
          onSelect={(page) => onSelectSection?.(page)}
        >
          {null}
        </SettingsSplit>
        {appRows}
        {error ? (
          <Notice tone="error" title={t.settings.signOut}>
            {wording.signOutFailed}
          </Notice>
        ) : null}
        {lockGroup}
        {signOutGroup}
      </div>
    );
  }

  return (
    <div
      data-settings-root=""
      aria-busy={busy || undefined}
      className="flex flex-col gap-6 px-4 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-4"
    >
      {profile}

      {appRows}

      <SettingsGroup>
        <SettingsNavRow
          label={t.settings.displayPreferences}
          icon="sliders"
          value={preferences.currency}
          slug="preferences"
          disabled={busy}
          onOpenPage={onOpenPage}
        />
        <SettingsNavRow
          label={t.settings.appearance}
          icon="palette"
          value={themeName(selection.theme, t)}
          slug="appearance"
          disabled={busy}
          onOpenPage={onOpenPage}
        />
        <SettingsNavRow
          label={t.settings.notifications}
          icon="bell"
          slug="notifications"
          disabled={busy}
          onOpenPage={onOpenPage}
        />
        {showSecurity ? (
          <SettingsNavRow
            label={t.settings.securityPrivacy}
            icon="shield"
            value={securityValue}
            slug="security"
            disabled={busy}
            onOpenPage={onOpenPage}
          />
        ) : null}
      </SettingsGroup>

      <SettingsGroup>
        <SettingsNavRow
          label={t.settings.networkRpc}
          icon="network"
          value={
            <span className="inline-block max-w-36 truncate align-bottom">{network.name}</span>
          }
          slug="network"
          disabled={busy}
          onOpenPage={onOpenPage}
        />
        <SettingsNavRow
          label={t.nav.contacts}
          icon="people"
          value={contacts > 0 ? String(contacts) : undefined}
          slug="contacts"
          disabled={busy}
          onOpenPage={onOpenPage}
        />
      </SettingsGroup>

      <SettingsGroup>
        <SettingsNavRow
          label={t.settings.advanced}
          icon="code"
          value={preferences.developerMode ? t.settings.valueOn : undefined}
          slug="advanced"
          disabled={busy}
          onOpenPage={onOpenPage}
        />
      </SettingsGroup>

      <SettingsGroup>
        <SettingsNavRow
          label={t.settings.about}
          icon="info"
          value={APP_VERSION}
          slug="about"
          disabled={busy}
          onOpenPage={onOpenPage}
        />
      </SettingsGroup>

      {error ? (
        <Notice tone="error" title={t.settings.signOut}>
          {wording.signOutFailed}
        </Notice>
      ) : null}

      {lockGroup}
      {signOutGroup}
    </div>
  );
}
