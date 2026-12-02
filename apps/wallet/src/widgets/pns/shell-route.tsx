'use client';

/** Shell registration of this view directory. View tasks edit only this file. */
import { registerShellRoute } from '@/widgets/shell/registerShellRoute';
import { NameDetailPage } from './NameDetail';
import { NamesProgressPage } from './NamesProgress';
import { PNSWidget } from './PNSWidget';
import './palette';

registerShellRoute({
  screen: 'pns',
  kind: 'pushed',
  parent: 'discover',
  component: PNSWidget,
  pages: { register: NamesProgressPage, 'name/:label': NameDetailPage },
  // Desktop: the root and the progress page are form columns; the name detail is a wide page (facts and
  // actions side by side).
  desktop: { layout: 'form', form: 'page', pages: { register: { layout: 'form' }, 'name/:label': { layout: 'wide' } } },
});
export { PNSWidget } from './PNSWidget';
