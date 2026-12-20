'use client';

import type { ReactNode } from 'react';
import { KeyRound, Plus, RotateCcw } from 'lucide-react';
import { Notice } from '@/components/ui/feedback';
import { ListGroup, ListRow } from '@/components/ui/rows';
import type { Eip6963ProviderDetail } from '@sidioralabs/paxeer-wallet';
import type { SetupFlow } from '@/widgets/walletSetup';
import { FRAME_BODY, FRAME_TITLE, OnboardingFrame } from './OnboardingFrame';
import { useOnboardingCopy } from './onboarding-copy';
import { useLegacyImportCopy, useLegacyWalletRecords } from '@/wallet/legacy-wallet';

export interface SelfCustodyOptionsProps {
  injected: readonly Eip6963ProviderDetail[];
  busy: boolean;
  error: string | null;
  onBack: () => void;
  onConnectInjected: (uuid: string) => void;
  /**
   * The option groups of the encrypted wallet on this device (the unlock row and the "This device" group
   * with its footnote), drawn above the browser wallets. Supplied by the self-custody flows.
   */
  deviceOptions?: ReactNode;
  unlockRow?: ReactNode;
  replacing?: boolean;
  /** This browser can keep an encrypted wallet (the three device rows are enabled). */
  localAvailable?: boolean;
  /** Opens a setup flow (create, restore, import) in the first-run frame. */
  onSetup?: (flow: SetupFlow) => void;
}

/** "Use your own keys": the self-custody option list (page of the onboarding frame, step `self-custody`). */
export function SelfCustodyOptions({
  injected,
  busy,
  error,
  onBack,
  onConnectInjected,
  deviceOptions,
  unlockRow,
  replacing = false,
  localAvailable = false,
  onSetup,
}: SelfCustodyOptionsProps) {
  const copy = useOnboardingCopy();
  const legacyCopy = useLegacyImportCopy();
  const legacyRecords = useLegacyWalletRecords();
  return (
    <OnboardingFrame view="self-custody" onBack={onBack}>
      <h1 className={FRAME_TITLE}>{copy.selfCustodyTitle}</h1>
      <p className={FRAME_BODY}>{copy.selfCustodyBody}</p>
      {error && (
        <Notice tone="error" className="mt-4">
          {copy.walletNotConnected}
        </Notice>
      )}
      {unlockRow && <div className="mt-6">{unlockRow}</div>}
      {deviceOptions && <div className="mt-6 flex flex-col gap-6">{deviceOptions}</div>}
      {!!legacyRecords?.length && onSetup && (
        <ListGroup surface="raised" className="mt-6">
          <ListRow
            kind="nav"
            icon={<RotateCcw />}
            title={legacyCopy.offer}
            disabled={!localAvailable || busy}
            onClick={() => onSetup('legacy')}
            className="desktop:bg-pax-control"
          />
        </ListGroup>
      )}
      {!deviceOptions && onSetup && (
        <ListGroup
          eyebrow={copy.deviceGroup}
          surface="raised"
          className="mt-6"
          footnote={localAvailable ? undefined : copy.deviceUnavailable}
        >
          {(
            [
              ['create', <Plus key="i" />, copy.createWallet, copy.createWalletSub],
              ['restore', <RotateCcw key="i" />, copy.restoreWallet, copy.restoreWalletSub],
              ['import', <KeyRound key="i" />, copy.importKey, copy.importKeySub],
            ] as const
          ).map(([flow, icon, title, sub]) => (
            <ListRow
              key={flow}
              kind="nav"
              icon={icon}
              title={title}
              sub={replacing ? copy.replacesDevice : sub}
              disabled={!localAvailable || busy}
              onClick={() => onSetup(flow)}
              className="desktop:bg-pax-control"
            />
          ))}
        </ListGroup>
      )}
      {injected.length > 0 && (
        <ListGroup eyebrow={copy.browserWallet} surface="raised" className="mt-6">
          {injected.map((detail) => (
            // Kit gap (navigation row 6.15): no busy state that swaps the chevron for a spinner; rows are disabled while busy.
            <ListRow
              key={detail.info.uuid}
              kind="nav"
              size={72}
              disabled={busy}
              onClick={() => onConnectInjected(detail.info.uuid)}
              leading={
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={detail.info.icon}
                  alt=""
                  className="size-10 shrink-0 rounded-10 object-contain"
                />
              }
              title={detail.info.name}
              sub={copy.browserWalletSub}
              className="desktop:bg-pax-control"
            />
          ))}
        </ListGroup>
      )}
    </OnboardingFrame>
  );
}
