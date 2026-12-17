'use client';

import { useRef, type RefObject } from 'react';
import { Avatar, Sheet, TabStrip } from '@/ui/primitives';
import CopyAddress from '@/ui/shared/copy-address';
import { shortAddress } from '@/utils/format';
import FundingPanel from '@/widgets/funding/funding-panel';
import TransferPanel from '@/widgets/funding/transfer-panel';
import ReconnectPanel from '@/widgets/wallet-recovery/reconnect-panel';
import AccountMenu from './account-menu';
import { WalletMark } from './sign-in-wallet-row';

export type AccountMenuTab = 'account' | 'receive' | 'send' | 'reconnect';
type PanelTab = Exclude<AccountMenuTab, 'account'>;

interface WalletModalProps {
  open: boolean;
  tab: AccountMenuTab;
  onTabChange: (tab: AccountMenuTab) => void;
  onClose: () => void;
  address: string;
  usdlBalance?: bigint | null;
  displayName: string | null;
  avatarUrl: string | null;
  connectorName: string | null;
  connectorIcon: string | null | undefined;
  onLogOut: () => Promise<void>;
  /** The header avatar button the account menu hangs under. */
  anchorRef?: RefObject<HTMLButtonElement | null>;
}

const titles: Record<PanelTab, string> = { receive: 'Deposit', send: 'Send', reconnect: 'Reconnect wallet' };
const tabs: { id: PanelTab; label: string }[] = [
  { id: 'receive', label: 'Deposit' },
  { id: 'send', label: 'Send' },
  { id: 'reconnect', label: 'Reconnect' },
];

/**
 * Signed-in account surfaces. The account tab is the menu popover under the header avatar
 * (profile, rewards, account rows, Log out); Deposit, Send and Reconnect open in a sheet.
 */
export default function WalletModal({ open, tab, onTabChange, onClose, address, usdlBalance, displayName, avatarUrl, connectorName, connectorIcon, onLogOut, anchorRef }: WalletModalProps) {
  const detached = useRef<HTMLButtonElement | null>(null);
  const name = displayName ?? shortAddress(address, 6, 4);
  const idPrefix = 'account-menu';

  if (tab === 'account') {
    return (
      <AccountMenu
        open={open}
        anchorRef={anchorRef ?? detached}
        onClose={onClose}
        onOpenPanel={onTabChange}
        address={address}
        displayName={displayName}
        avatarUrl={avatarUrl}
        connectorName={connectorName}
        connectorIcon={connectorIcon}
        onLogOut={onLogOut}
      />
    );
  }

  return (
    <Sheet open={open} onClose={onClose} size="sm" title={titles[tab]} closeLabel="Close account menu">
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <Avatar src={avatarUrl} name={name} size="lg" badge={connectorIcon || connectorName ? <WalletMark icon={connectorIcon} name={connectorName ?? 'Wallet'} size="sm" className="rounded-pill bg-surface-2" /> : undefined} />
          <div className="min-w-0 flex-1">
            <p dir="auto" className="break-words text-base font-semibold text-text">{name}</p>
            <p className="flex flex-wrap items-center gap-1 text-sm text-text-muted">
              {displayName ? <span dir="ltr" className="font-mono-sl">{shortAddress(address, 6, 4)}</span> : null}
              <CopyAddress address={address} variant="icon" />
              {connectorName ? <span className="text-text-faint">via {connectorName}</span> : null}
            </p>
          </div>
        </div>

        <TabStrip tabs={tabs} active={tab} onChange={onTabChange} label="Account sections" variant="filled" idPrefix={idPrefix} />

        <div id={`${idPrefix}-panel-${tab}`} role="tabpanel" aria-labelledby={`${idPrefix}-tab-${tab}`} className="flex flex-col gap-2">
          {tab === 'receive' ? <FundingPanel headerBalance={usdlBalance} /> : null}
          {tab === 'send' ? <TransferPanel /> : null}
          {tab === 'reconnect' ? <ReconnectPanel /> : null}
        </div>
      </div>
    </Sheet>
  );
}
