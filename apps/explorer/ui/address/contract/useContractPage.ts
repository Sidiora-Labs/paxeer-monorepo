import React from 'react';

import type { Address } from 'types/api/address';

import getCheckedSummedAddress from 'lib/address/getCheckedSummedAddress';
import useApiQuery from 'lib/api/useApiQuery';
import { isLaunchpadSurfaceRuntime } from 'lib/contracts/launchpadSurfaces';
import * as stubs from 'stubs/contract';

import useRetiredContract from './alerts/useRetiredContract';
import { CONTRACT_TAB_IDS, getVerifiedTwin } from './utils';

const EDITOR_ROOT = 'https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min/vs';

export default function useContractPage(hash: string, tab: string, enabled: boolean, address?: Address) {
  const active = enabled && Boolean(hash) && Boolean(address?.is_contract) && (tab === 'contract' || CONTRACT_TAB_IDS.includes(tab));
  // Unverified contracts also need the verified twin in the address summary.
  const checkTwin = Boolean(enabled && hash && address?.is_contract && !address.is_verified);
  const contractQuery = useApiQuery('general:contract', {
    pathParams: { hash: getCheckedSummedAddress(hash) },
    queryOptions: {
      enabled: active || checkTwin,
      refetchOnMount: false,
      ...(!address?.is_verified && { retry: false }),
      throwOnError: false,
      staleTime: Infinity,
      placeholderData: address?.is_verified ? stubs.CONTRACT_CODE_VERIFIED : stubs.CONTRACT_CODE_UNVERIFIED,
    },
    logError: false,
  });

  React.useEffect(() => {
    if (!active) {
      return;
    }

    // Preload only. The editor owns script execution and file selection.
    for (const file of [ 'loader.js', 'editor/editor.main.js' ]) {
      const href = `${ EDITOR_ROOT }/${ file }`;
      if (document.head.querySelector(`link[rel="preload"][href="${ href }"]`)) continue;
      const link = document.createElement('link');
      link.rel = 'preload';
      link.as = 'script';
      link.href = href;
      document.head.append(link);
    }
  }, [ active ]);

  const data = contractQuery.isPlaceholderData ? undefined : contractQuery.data;
  const isNetworkSurface = !data?.is_verified && isLaunchpadSurfaceRuntime(data?.deployed_bytecode);
  const { isRetired, isLoading: checkingRuntime } = useRetiredContract({
    addressHash: isNetworkSurface ? undefined : address?.hash,
    deployedBytecode: data?.deployed_bytecode,
    isChangedBytecode: Boolean(data?.is_changed_bytecode),
  });
  const hideProxy = isNetworkSurface || checkingRuntime || isRetired;
  const twin = !hideProxy && !address?.is_verified ? getVerifiedTwin(data) : undefined;
  const addressData = React.useMemo(() => address && hideProxy ?
    { ...address, proxy_type: null, implementations: null } : address, [ address, hideProxy ]);

  return { addressData, contractQuery, twin, hideProxy };
}
