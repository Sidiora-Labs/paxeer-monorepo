'use client';

import { ListRow } from '@/components/ui';
import { NetworkSwitcher, useActiveNetwork } from '@/components/NetworkSwitcher';
import { preferencesRepository } from '@/platform/storage/repositories';
import { useLocale } from '@/providers/LocaleProvider';
import { ReadRow, SettingsGroup } from '../SettingsGroup';
import { SettingsPageFrame, type SettingsPageProps } from './SettingsPageFrame';

export function NetworkPage({ onOpenPage, showHeading }: SettingsPageProps) {
  const { t } = useLocale();
  const activeNetwork = useActiveNetwork();
  const custom = Boolean(preferencesRepository.read().customRpc);
  return (
    <SettingsPageFrame title={t.settings.networkRpc} showHeading={showHeading}>
      <SettingsGroup>
        <ReadRow title={t.settings.network} value={activeNetwork.name} />
        <ReadRow title={t.settings.chainId} value={String(activeNetwork.chainId)} />
      </SettingsGroup>
      <NetworkSwitcher
        labels={{
          region: t.settings.networksRegion,
          networks: t.settings.networks,
          active: t.settings.networkActive,
          chainId: t.settings.networkChainId,
          remove: t.settings.networkRemove,
          removeTitle: t.settings.networkRemoveTitle,
          removeNote: t.settings.networkRemoveNote,
          removeAction: t.settings.networkRemoveAction,
          cancel: t.common.cancel,
          addTitle: t.settings.networkAddTitle,
          addField: t.settings.networkAddField,
          addAction: t.settings.networkAddAction,
          checking: t.settings.networkChecking,
          atLimit: t.settings.networkAtLimit,
          switched: t.settings.networkSwitched,
          removed: t.settings.networkRemoved,
          added: t.settings.networkAdded,
        }}
      />
      <SettingsGroup>
        <ListRow
          title={t.settings.customRpc}
          value={custom ? t.settings.rpcCustom : t.settings.rpcDefault}
          onClick={() => onOpenPage?.('network/rpc')}
        />
      </SettingsGroup>
    </SettingsPageFrame>
  );
}
