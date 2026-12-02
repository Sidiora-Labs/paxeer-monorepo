'use client';

/** Shell registration of this view directory. View tasks edit only this file. */
// registerShellHost (also exported by '@/widgets/shell') is taken from its own module: the shell's index imports
// this file through its route registry, so the index is not evaluated yet when this file runs.
import { registerShellHost, registerShellRoute } from '@/widgets/shell/registerShellRoute';
import { AccountDetails } from './AccountDetails';
import { AddAccount } from './AddAccount';
import { AccountsSheet } from './AccountsSheet';
import { AccountSetupHost } from './setupWindow';
import './palette';

registerShellRoute({
  screen: 'accounts',
  kind: 'sheet',
  parent: 'portfolio',
  component: AccountsSheet,
  pages: { account: AccountDetails, add: AddAccount },
  // Desktop: the popover under the header's account control; Account details and "Add or
  // connect wallet" are 420 dialogs.
  desktop: { form: 'popover', pages: { account: { form: 'dialog', width: 420 }, add: { form: 'dialog', width: 420 } } },
});

// R42: the setup flow started from "Add or connect wallet" outlives the add dialog in this session host.
registerShellHost('account-setup', AccountSetupHost);
