'use client';

/** Shell registration of this view directory. View tasks edit only this file. */
// registerShellHost (also exported by '@/widgets/shell') is taken from its own module: the shell's index imports
// this file through its route registry, so the index is not evaluated yet when this file runs.
import { registerShellHost, registerShellRoute } from '@/widgets/shell/registerShellRoute';
import { AccountDetails, AccountSecretPage } from './AccountDetails';
import { AddAccount } from './AddAccount';
import { AccountsSheet } from './AccountsSheet';
import { AccountSetupHost } from './setupWindow';
import './palette';

function AccountKeyPage() {
  return <AccountSecretPage kind="key" />;
}

function AccountStoredSecretPage() {
  return <AccountSecretPage />;
}

registerShellRoute({
  screen: 'accounts',
  kind: 'sheet',
  parent: 'portfolio',
  component: AccountsSheet,
  pages: {
    account: AccountDetails,
    'edit/:id': AccountDetails,
    'secret/:id': AccountStoredSecretPage,
    'key/:id': AccountKeyPage,
    add: AddAccount,
  },
  dirtyAware: true,
  // Desktop: the popover under the header's account control; Account details and "Add or
  // connect wallet" are 420 dialogs.
  desktop: {
    form: 'popover',
    pages: {
      account: { form: 'dialog', width: 420 },
      'edit/:id': { form: 'dialog', width: 420 },
      'secret/:id': { form: 'dialog', width: 420 },
      'key/:id': { form: 'dialog', width: 420 },
      add: { form: 'dialog', width: 420 },
    },
  },
});

// R42: the setup flow started from "Add or connect wallet" outlives the add dialog in this session host.
registerShellHost('account-setup', AccountSetupHost);
