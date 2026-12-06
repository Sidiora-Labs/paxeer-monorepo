'use client';

import { registerShellRoute } from '@/widgets/shell/registerShellRoute';
import { useShellHeader } from '@/widgets/shell/useShell';
import { useLocale } from '@/providers/LocaleProvider';
import { BROWSER_MESSAGES } from '@/lib/locale/browser-messages';
import { BrowserWidget } from './BrowserWidget';

function BrowserRoute() {
  const { locale } = useLocale();
  const { title } = BROWSER_MESSAGES[locale];
  useShellHeader({ variant: 'pushed', title, largeTitle: true }, [title]);
  return <BrowserWidget />;
}

registerShellRoute({
  screen: 'browser',
  kind: 'pushed',
  parent: 'discover',
  component: BrowserRoute,
  desktop: { layout: 'wide', form: 'page' },
});

export { BrowserWidget } from './BrowserWidget';
