import { Box, Grid, GridItem } from '@chakra-ui/react';
import dynamic from 'next/dynamic';
import React from 'react';

import config from 'configs/app';
import useIsMobile from 'lib/hooks/useIsMobile';
import { BannersInFooter } from 'ui/home/BannersInFooter';
import { HomeRpcDataContextProvider } from 'ui/home/fallbacks/rpcDataContext';
import HeroBanner from 'ui/home/HeroBanner';
import { InitialHomeSkeleton } from 'ui/shared/layout/InitialHomeSkeleton';
import { SearchActivityContext } from 'ui/shared/search/SearchActivity';

const loadStats = () => import('ui/home/Stats');
const loadLatestBlocks = () => import('ui/home/LatestBlocks');
const loadLatestArbitrumL2Batches = () => import('ui/home/latestBatches/LatestArbitrumL2Batches');
const loadLatestZkEvmL2Batches = () => import('ui/home/latestBatches/LatestZkEvmL2Batches');
const loadPromotionalBanners = () => import('ui/home/PromotionalBanners');
const loadTickerStrip = () => import('ui/home/TickerStrip');
const loadTransactions = () => import('ui/home/Transactions');
const loadAdBanner = () => import('ui/shared/ad/AdBanner');
const Stats = dynamic(loadStats, { ssr: false });
const MarketCharts = dynamic(() => loadStats().then(module => module.MarketCharts), { ssr: false });
const LatestBlocks = dynamic(loadLatestBlocks, { ssr: false });
const LatestArbitrumL2Batches = dynamic(loadLatestArbitrumL2Batches, { ssr: false });
const LatestZkEvmL2Batches = dynamic(loadLatestZkEvmL2Batches, { ssr: false });
const PromotionalBanners = dynamic(loadPromotionalBanners, { ssr: false });
const TickerStrip = dynamic(loadTickerStrip, { ssr: false });
const Transactions = dynamic(loadTransactions, { ssr: false });
const AdBanner = dynamic(loadAdBanner, { ssr: false });

const rollupFeature = config.features.rollup;

export async function preloadHomeModules(loaders: Array<() => Promise<unknown>>): Promise<void> {
  await Promise.allSettled(loaders.map(loader => loader()));
}

const Home = () => {
  const isMobile = useIsMobile();
  const [ searchPending, setSearchPending ] = React.useState(false);
  const searchHoldExpired = React.useRef(false);
  const searchHoldTimer = React.useRef<number | undefined>(undefined);
  const setSearchActivity = React.useCallback((pending: boolean) => {
    if (pending && searchHoldExpired.current) return;
    if (!pending) searchHoldExpired.current = false;
    setSearchPending(pending);
  }, []);
  const [ showRest, setShowRest ] = React.useState(false);
  const [ modulesReady, setModulesReady ] = React.useState(false);

  React.useEffect(() => {
    if (!searchPending) {
      if (searchHoldTimer.current !== undefined) window.clearTimeout(searchHoldTimer.current);
      searchHoldTimer.current = undefined;
      return;
    }
    searchHoldTimer.current = window.setTimeout(() => {
      searchHoldExpired.current = true;
      setSearchPending(false);
    }, 3000);
    return () => {
      if (searchHoldTimer.current !== undefined) window.clearTimeout(searchHoldTimer.current);
    };
  }, [ searchPending ]);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      const loaders: Array<() => Promise<unknown>> = [ loadStats, loadPromotionalBanners, loadTickerStrip, loadTransactions ];
      if (rollupFeature.isEnabled && !rollupFeature.homepage.showLatestBlocks) {
        loaders.push(rollupFeature.type === 'zkEvm' ? loadLatestZkEvmL2Batches : loadLatestArbitrumL2Batches);
      } else {
        loaders.push(loadLatestBlocks);
      }
      if (isMobile) loaders.push(loadAdBanner);
      void preloadHomeModules(loaders).then(() => setModulesReady(true));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [ isMobile ]);

  React.useEffect(() => {
    if (searchPending || !modulesReady) return;

    let cancelled = false;
    const release = () => {
      if (!cancelled) React.startTransition(() => setShowRest(true));
    };
    const idle = 'requestIdleCallback' in window ? window.requestIdleCallback(release, { timeout: 1200 }) : undefined;
    const timeout = idle === undefined ? window.setTimeout(release, 0) : undefined;

    return () => {
      cancelled = true;
      if (idle !== undefined) window.cancelIdleCallback(idle);
      if (timeout !== undefined) window.clearTimeout(timeout);
    };
  }, [ modulesReady, searchPending ]);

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
    <SearchActivityContext.Provider value={ setSearchActivity }>
      <HomeRpcDataContextProvider>
        <Box as="main" minW={ 0 }>
          <BannersInFooter.Provider value={ true }>
            <HeroBanner/>
          </BannersInFooter.Provider>
          { !showRest && <InitialHomeSkeleton/> }
          { showRest && (
            <>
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
            </>
          ) }
        </Box>
      </HomeRpcDataContextProvider>
    </SearchActivityContext.Provider>
  );
};

export default Home;
