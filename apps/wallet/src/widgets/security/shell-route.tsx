'use client';

/**
 * Shell part of the Security view directory. Security is a group of pages of the Settings sheet
 * (`?screen=settings&page=security…`): this module exports them as one map, `securityShellPages`, which
 * `widgets/settings/shell-route.tsx` spreads into the Settings sheet's pages, and `securityDesktopPages`,
 * spread into its `desktop.pages`. It registers no route.
 */
import type { ComponentType } from 'react';
import type { DesktopForm } from '@/domains/shell';
import type { DesktopWidth, ShellRouteComponent } from '@/widgets/shell/registerShellRoute';
import { AutoLockPage } from './AutoLockPage';
import { ChangePinPage } from './ChangePinPage';
import { useSecurityHeader } from './deps';
import { DeviceLockPage } from './DeviceLockPage';
import { SecretPage } from './SecretPage';
import { SecurityPage } from './SecurityPage';
import { useSecurityWording, type SecurityWording } from './wording';

function page(
  titleKey: keyof Pick<
    SecurityWording,
    'security' | 'changePin' | 'autoLock' | 'deviceLock' | 'recoveryPhrase' | 'privateKey'
  >,
  Body: ComponentType,
  largeTitle = true
): ShellRouteComponent {
  function SecurityShellPage() {
    const title = useSecurityWording()[titleKey];
    useSecurityHeader({ variant: 'sheet-pushed', title, largeTitle }, [title]);
    return <Body />;
  }
  SecurityShellPage.displayName = `SecurityShellPage(${titleKey})`;
  return SecurityShellPage;
}

const RecoveryPhrasePage = () => <SecretPage kind="phrase" />;
const PrivateKeyPage = () => <SecretPage kind="key" />;

/** The Security pages of the Settings sheet, keyed by page path. */
export const securityShellPages: Record<string, ShellRouteComponent> = {
  security: page('security', SecurityPage),
  'security/change-pin': page('changePin', ChangePinPage, false),
  'security/auto-lock': page('autoLock', AutoLockPage),
  'security/device-lock': page('deviceLock', DeviceLockPage, false),
  'security/recovery-phrase': page('recoveryPhrase', RecoveryPhrasePage, false),
  'security/private-key': page('privateKey', PrivateKeyPage, false),
};

/** Desktop forms of the Security pages: Change PIN is a 420 dialog; the others stay panes of the split. */
export const securityDesktopPages: Record<string, { form?: DesktopForm; width?: DesktopWidth }> = {
  'security/change-pin': { form: 'dialog', width: 420 },
};
