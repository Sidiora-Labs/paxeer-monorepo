import { Box } from '@chakra-ui/react';
import React from 'react';

import type { TabItemRegular } from 'toolkit/components/AdaptiveTabs/types';

import config from 'configs/app';
import RoutedTabs from 'toolkit/components/RoutedTabs/RoutedTabs';
import TokenTransfersCrossChain from 'ui/crossChain/transfers/TokenTransfersCrossChain';
import TextAd from 'ui/shared/ad/TextAd';
import { Footnote, TableCard, TitleRow } from 'ui/shared/scan';
import TokenTransfersLocal from 'ui/tokenTransfers/TokenTransfersLocal';

const TokenTransfers = () => {

  const tabs: Array<TabItemRegular> = [
    {
      id: 'local',
      title: 'Transfers',
      component: <TokenTransfersLocal/>,
    },
    config.features.crossChainTxs.isEnabled && {
      id: 'cross_chain',
      title: 'Cross-chain transfers',
      component: <TableCard summary="Cross-chain transfers"><Box p={ 4 }><TokenTransfersCrossChain/></Box></TableCard>,
    },
  ].filter(Boolean);

  return (
    <>
      <TitleRow kind="Token transfers"/>
      <Box mt={ 8 } css={{ '& [role=tabpanel]': { pt: 3 } }}>
        <RoutedTabs tabs={ tabs } displayMode="entity"/>
      </Box>
      <Box mt={ 4 }><Footnote>Token transfers record the movement of tokens between addresses.</Footnote></Box>
      <TextAd mt={ 4 }/>
    </>
  );
};

export default TokenTransfers;
