'use client';

/** Shell registration of this view directory. View tasks edit only this file. */
import { registerShellRoute } from '@/widgets/shell/registerShellRoute';
import { DiscoverWidget } from './DiscoverWidget';
import { DiscoverTokensPage } from './DiscoverTokensPage';
import './palette';

// Desktop: both are wide pages (the root's search keeps itself to 480; the rankings table takes the track).
registerShellRoute({ screen: 'discover', kind: 'tab', parent: 'discover', component: DiscoverWidget, desktop: { layout: 'wide' } });
registerShellRoute({
  screen: 'discover-tokens',
  kind: 'pushed',
  parent: 'discover',
  component: DiscoverTokensPage,
  desktop: { layout: 'wide' },
});
export { DiscoverWidget } from './DiscoverWidget';
export { DiscoverTokensPage } from './DiscoverTokensPage';
