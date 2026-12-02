'use client';

/** Shell registration of this view directory. View tasks edit only this file. */
import { registerShellRoute } from '@/widgets/shell/registerShellRoute';
import { ReceiveNetworkPage, ReceiveWidget } from './ReceiveWidget';

registerShellRoute({
  screen: 'receive',
  kind: 'sheet',
  parent: 'portfolio',
  component: ReceiveWidget,
  pages: { 'qr/:chain': ReceiveNetworkPage },
  /* Desktop: a 420 dialog; the QR step is pushed inside it. */
  desktop: { layout: 'form', form: 'dialog', width: 420 },
});
