'use client';

import { registerShellRoute } from '@/widgets/shell/registerShellRoute';
import { useShellHeader } from '@/widgets/shell/useShell';
import { useLocale } from '@/providers/LocaleProvider';
import { AGENT_WALLETS_MESSAGES } from '@/lib/locale/agent-wallets-messages';
import { AgentWalletsWidget } from './AgentWalletsWidget';

function AgentWalletsRoute() {
  const { locale } = useLocale();
  const { title } = AGENT_WALLETS_MESSAGES[locale];
  useShellHeader({ variant: 'pushed', title, largeTitle: true }, [title]);
  return <AgentWalletsWidget />;
}

registerShellRoute({
  screen: 'agent-wallets',
  kind: 'pushed',
  parent: 'settings',
  component: AgentWalletsRoute,
  desktop: { layout: 'wide', form: 'page' },
});

export { AgentWalletsWidget } from './AgentWalletsWidget';
