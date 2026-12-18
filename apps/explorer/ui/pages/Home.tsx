import { Box, Grid, GridItem } from '@chakra-ui/react';
import React from 'react';

import config from 'configs/app';
import useIsMobile from 'lib/hooks/useIsMobile';
import { HomeRpcDataContextProvider } from 'ui/home/fallbacks/rpcDataContext';
import HeroBanner from 'ui/home/HeroBanner';
import LatestArbitrumL2Batches from 'ui/home/latestBatches/LatestArbitrumL2Batches';
import LatestZkEvmL2Batches from 'ui/home/latestBatches/LatestZkEvmL2Batches';
import LatestBlocks from 'ui/home/LatestBlocks';
import PromotionalBanners, { BannersInFooter } from 'ui/home/PromotionalBanners';
import Stats, { MarketCharts } from 'ui/home/Stats';
import TickerStrip from 'ui/home/TickerStrip';
import Transactions from 'ui/home/Transactions';
import AdBanner from 'ui/shared/ad/AdBanner';

const rollupFeature = config.features.rollup;

const Home = () => {
  const isMobile = useIsMobile();

  const leftWidget = (() => {
    if (rollupFeature.isEnabled && !rollupFeature.homepage.showLatestBlocks) {
      switch (rollupFeature.type) {
        case 'zkEvm':
          return <LatestZkEvmL2Batches/>;
        case 'arbitrum':
          return <LatestArbitrumL2Batches/>;
      }
    }

    return <LatestBlocks/>;
  })();

  return (
    <HomeRpcDataContextProvider>
      <Box as="main" minW={ 0 }>
        <BannersInFooter.Provider value={ true }>
          <HeroBanner/>
        </BannersInFooter.Provider>
        <Stats/>
        <Grid
          data-label="home-lists"
          mt={ 6 }
          templateColumns={{ base: 'minmax(0, 1fr)', lg: 'repeat(2, minmax(0, 1fr))' }}
          gap={ 4 }
          alignItems="start"
        >
          <GridItem minW={ 0 }>
            { leftWidget }
          </GridItem>
          <GridItem minW={ 0 }>
            <Transactions/>
          </GridItem>
        </Grid>
        <TickerStrip/>
        <MarketCharts/>
        { isMobile && <AdBanner mt={ 4 } mx="auto" justifyContent="center" format="mobile"/> }
        <PromotionalBanners/>
      </Box>
    </HomeRpcDataContextProvider>
  );
};

export default Home;
