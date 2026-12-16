'use client';

/**
 * The Settings pages as shell pages: slug → component. Each page sets its sheet-pushed
 * header and gets the shell's push and toast; the page components stay usable alone.
 */
import { createElement, type ComponentType, type ReactNode } from 'react';
import type { MessageCatalog } from '@/lib/locale/messages';
import type { Locale } from '@/lib/locale';
import { CONNECTED_APPS_MESSAGES } from '@/lib/locale/connected-apps-messages';
import { useLocale } from '@/providers/LocaleProvider';
import { ShellPinnedActions } from '@/widgets/shell/ShellPinnedActions';
import { useShell, useShellHeader } from '@/widgets/shell/useShell';
import { useInterface } from '@/theme/interface';
import { AboutPage } from './pages/AboutPage';
import { AdvancedPage } from './pages/AdvancedPage';
import { AppearancePage } from './pages/AppearancePage';
import { CurrencyPage } from './pages/CurrencyPage';
import { ConnectedAppsPage } from './pages/ConnectedAppsPage';
import { LanguagePage } from './pages/LanguagePage';
import { NetworkPage } from './pages/NetworkPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { PreferencesPage } from './pages/PreferencesPage';
import { RpcPage } from './pages/RpcPage';
import type { SettingsPageProps } from './pages/SettingsPageFrame';

/** A Settings page slug: one or two lowercase segments. */
export const SETTINGS_SLUG_RE = /^[a-z][a-z-]*(?:\/[a-z][a-z-]*)?$/;

type PageComponent = ComponentType<
  SettingsPageProps & { pinned?: (actions: ReactNode) => ReactNode }
>;

const pinned = (actions: ReactNode) => createElement(ShellPinnedActions, null, actions);

function shellPage(
  title: (t: MessageCatalog, locale: Locale) => string,
  page: PageComponent,
  withPinned = false
) {
  function SettingsShellPage() {
    const { t, locale } = useLocale();
    const { pushSheetPage, toast, pop } = useShell();
    // The pinned bottom area is the phone's; in a desktop dialog or pane the actions stand inline.
    const phone = useInterface() === 'phone';
    const heading = title(t, locale);
    useShellHeader({ variant: 'sheet-pushed', title: heading, largeTitle: true }, [heading]);
    return createElement(page, {
      showHeading: false,
      onOpenPage: (slug: string) => pushSheetPage(slug),
      notify: (text: string) => void toast({ title: text }),
      onDone: pop,
      ...(withPinned && phone ? { pinned } : {}),
    });
  }
  return SettingsShellPage;
}

export const SETTINGS_PAGES: Record<string, ComponentType> = {
  'connected-apps': shellPage(
    (_t, locale) => CONNECTED_APPS_MESSAGES[locale].title,
    ConnectedAppsPage
  ),
  preferences: shellPage((t) => t.settings.displayPreferences, PreferencesPage),
  'preferences/currency': shellPage((t) => t.settings.currency, CurrencyPage),
  'preferences/language': shellPage((t) => t.settings.language, LanguagePage),
  appearance: shellPage((t) => t.settings.appearance, AppearancePage),
  network: shellPage((t) => t.settings.networkRpc, NetworkPage),
  'network/rpc': shellPage((t) => t.settings.customRpc, RpcPage, true),
  advanced: shellPage((t) => t.settings.advanced, AdvancedPage),
  notifications: shellPage((t) => t.settings.notifications, NotificationsPage),
  about: shellPage((t) => t.settings.about, AboutPage),
};

for (const slug of Object.keys(SETTINGS_PAGES)) {
  if (!SETTINGS_SLUG_RE.test(slug)) throw new Error(`Settings page ${slug} is not a slug`);
}
