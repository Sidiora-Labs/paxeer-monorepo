'use client';

/** Shell registration of this view directory. View tasks edit only this file. */
import { registerShellRoute } from '@/widgets/shell/registerShellRoute';
import { useViewAdapters } from '@/widgets/shell/useViewAdapters';
import { SwapWidget } from './SwapWidget';
import { SwapReviewSheet } from './SwapReviewSheet';
import { SwapResult } from './SwapResult';
import './palette';

function SwapRoute() {
  const a = useViewAdapters();
  return <SwapWidget onPaxscan={a.onPaxscan} />;
}

/* Desktop: the wide page (chart at the start, the 480 swap card at the end); review, progress and result are one 420 alertdialog. */
registerShellRoute({
  screen: 'swap',
  kind: 'tab',
  parent: 'swap',
  component: SwapRoute,
  desktop: { layout: 'wide', form: 'page' },
});
registerShellRoute({
  screen: 'swap-review',
  kind: 'sheet',
  parent: 'swap',
  component: SwapReviewSheet,
  pages: { result: SwapResult },
  desktop: {
    form: 'alertdialog',
    width: 420,
    pages: { result: { form: 'alertdialog', width: 420 } },
  },
});
