import { Box, HStack } from '@chakra-ui/react';
import React from 'react';

import config from 'configs/app';
import { useAppContext } from 'lib/contexts/app';
import * as cookies from 'lib/cookies';
import useIsMobile from 'lib/hooks/useIsMobile';
import useProvider from 'lib/web3/useProvider';
import RewardsButton from 'ui/rewards/RewardsButton';
import { frameColumn } from 'ui/shared/layout/utils';
import NetworkAddToWallet from 'ui/shared/NetworkAddToWallet';
import RollupStageBadge from 'ui/snippets/navigation/RollupStageBadge';
import TestnetBadge from 'ui/snippets/navigation/TestnetBadge';

import ColorModeToggle from './ColorModeToggle';
import DeFiDropdown from './DeFiDropdown';
import NetworkMenu from './NetworkMenu';
import Settings from './settings/Settings';
import TopBarStats from './TopBarStats';

const TopBar = ({ isHome, inMenu, children }: React.PropsWithChildren<{ isHome?: boolean; inMenu?: boolean }>) => {
  const hideAddToWalletButtonCookie = cookies.get(cookies.NAMES.HIDE_ADD_TO_WALLET_BUTTON, useAppContext().cookies);
  const [ isAddChainButtonVisible, setIsAddChainButtonVisible ] = React.useState(hideAddToWalletButtonCookie !== 'topbar');

  const web3 = useProvider();
  const isMobile = useIsMobile();
  const stripHeight = isHome ? '46px' : '54px';

  const hasAddChainButton = Boolean(
    isAddChainButtonVisible &&
    web3.data?.provider &&
    web3.data?.wallet &&
    config.chain.rpcUrls.length &&
    config.features.web3Wallet.isEnabled &&
    !config.features.multichain.isEnabled &&
    !isMobile,
  );
  const hasDeFiDropdown = Boolean(config.features.deFiDropdown.isEnabled);
  const handleAddSuccess = React.useCallback(() => {
    cookies.set(cookies.NAMES.HIDE_ADD_TO_WALLET_BUTTON, 'topbar', { expires: 3 * 365 });
    setIsAddChainButtonVisible(false);
  }, [ ]);

  return (
    <Box data-label="utility-bar" h={ inMenu ? 'auto' : stripHeight } borderBottomWidth={ inMenu ? 0 : '1px' } borderColor="hairline">
      <HStack
        { ...(!inMenu && frameColumn) }
        data-label="header-utilities"
        gap={ 2 }
        h="full"
        flexWrap={ inMenu ? 'wrap' : 'nowrap' }
        pb={ inMenu ? 4 : 0 }
      >
        <Box mr="auto" minW={ 0 } flexShrink={ 0 } w={ inMenu ? 'full' : undefined } maxW="100%" overflowX="auto">
          { !config.features.multichain.isEnabled && <TopBarStats noWrap/> }
        </Box>
        { children && <Box data-label="header-search" w="540px" minW={ 0 } flexShrink={ 1 }>{ children }</Box> }
        { inMenu && <ColorModeToggle/> }
        <Settings>
          <HStack flexWrap="wrap" gap={ 3 }>
            <TestnetBadge/>
            <RollupStageBadge/>
            { hasAddChainButton && <NetworkAddToWallet source="Top bar" onAddSuccess={ handleAddSuccess }/> }
            { hasDeFiDropdown && <DeFiDropdown/> }
            { config.features.rewards.isEnabled && <RewardsButton size="sm"/> }
          </HStack>
        </Settings>
        { !inMenu && <ColorModeToggle/> }
        <NetworkMenu/>
      </HStack>
    </Box>
  );
};

export default React.memo(TopBar);
