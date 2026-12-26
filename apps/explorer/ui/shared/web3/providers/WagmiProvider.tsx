import React from 'react';
import { WagmiProvider as WagmiProviderCore } from 'wagmi';

import { isInjected } from 'configs/app/features/blockchainInteraction';
import wagmiConfig from 'lib/web3/wagmiConfig';

import InjectedProvider from './InjectedProvider';

interface Props {
  children: React.ReactNode;
}

const WagmiProvider = ({ children }: Props) => {
  return (
    <WagmiProviderCore config={ wagmiConfig.config }>
      { isInjected ? <InjectedProvider>{ children }</InjectedProvider> : children }
    </WagmiProviderCore>
  );
};

export default React.memo(WagmiProvider);
