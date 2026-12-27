import { Box, Grid, GridItem } from '@chakra-ui/react';
import dynamic from 'next/dynamic';
import React from 'react';

import config from 'configs/app';
import { BannersInFooter } from 'ui/home/BannersInFooter';
import { HomeRpcDataContextProvider } from 'ui/home/fallbacks/rpcDataContext';
import HeroBanner from 'ui/home/HeroBanner';
import { InitialStats, Rows } from 'ui/shared/layout/InitialHomeSkeleton';
import { SearchActivityContext } from 'ui/shared/search/SearchActivity';

const loadStats = () => import('ui/home/Stats');
const loadLatestBlocks = () => import('ui/home/LatestBlocks');
const loadLatestArbitrumL2Batches = () => import('ui/home/latestBatches/LatestArbitrumL2Batches');
const loadLatestZkEvmL2Batches = () => import('ui/home/latestBatches/LatestZkEvmL2Batches');
const loadPromotionalBanners = () => import('ui/home/PromotionalBanners');
const loadTickerStrip = () => import('ui/home/TickerStrip');
const loadTransactions = () => import('ui/home/Transactions');
const Stats = React.lazy(loadStats);
const MarketCharts = dynamic(() => loadStats().then(module => module.MarketCharts), { ssr: false });
const LatestBlocks = React.lazy(loadLatestBlocks);
const LatestArbitrumL2Batches = dynamic(loadLatestArbitrumL2Batches, { ssr: false });
const LatestZkEvmL2Batches = dynamic(loadLatestZkEvmL2Batches, { ssr: false });
const PromotionalBanners = dynamic(loadPromotionalBanners, { ssr: false });
const TickerStrip = dynamic(loadTickerStrip, { ssr: false });
const Transactions = React.lazy(loadTransactions);

const rollupFeature = config.features.rollup;

// Start the independent imports when the home entry loads, alongside the client runtime.
// A failed speculative import must not block its siblings or prevent a normal mount.
export function preloadHomeModules(loaders: Array<() => Promise<unknown>>) {
  loaders.forEach(load => void load().catch(() => undefined));
}

if (typeof window !== 'undefined' && !config.features.multichain.isEnabled &&
  (window.location.pathname === config.app.basePath || window.location.pathname === config.app.basePath + '/')) {
  const loaders: Array<() => Promise<unknown>> = [ loadStats, loadTransactions ];
  if (rollupFeature.isEnabled && !rollupFeature.homepage.showLatestBlocks) {
    loaders.push(rollupFeature.type === 'zkEvm' ? loadLatestZkEvmL2Batches : loadLatestArbitrumL2Batches);
  } else {
    loaders.push(loadLatestBlocks);
  }
  preloadHomeModules(loaders);
}

const Home = () => {
  const [ searchPending, setSearchPending ] = React.useState(false);
  const searchHoldExpired = React.useRef(false);
  const searchHoldTimer = React.useRef<number | undefined>(undefined);
  const setSearchActivity = React.useCallback((pending: boolean) => {
    if (pending && searchHoldExpired.current) return;
    if (!pending) searchHoldExpired.current = false;
    setSearchPending(pending);
  }, []);
  const [ showRest, setShowRest ] = React.useState(false);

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
    if (searchPending || showRest) return;
    const timer = window.setTimeout(() => React.startTransition(() => setShowRest(true)), 0);
    return () => window.clearTimeout(timer);
  }, [ searchPending, showRest ]);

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
          <React.Suspense fallback={ <InitialStats/> }>
            <Stats/>
          </React.Suspense>
          <Grid
            data-label="home-lists"
            mt={ 6 }
            templateColumns={{ base: 'minmax(0, 1fr)', lg: 'repeat(2, minmax(0, 1fr))' }}
            gap={ 4 }
            alignItems="start"
          >
            <GridItem minW={ 0 }>
              <React.Suspense fallback={ <Rows title="Latest Blocks"/> }>
                { leftWidget }
              </React.Suspense>
            </GridItem>
            <GridItem minW={ 0 }>
              <React.Suspense fallback={ <Rows title="Latest Transactions"/> }>
                <Transactions/>
              </React.Suspense>
            </GridItem>
          </Grid>
          { showRest && (
            <>
              <TickerStrip/>
              <MarketCharts/>
              { config.UI.homepage.highlights && <PromotionalBanners/> }
            </>
          ) }
        </Box>
      </HomeRpcDataContextProvider>
    </SearchActivityContext.Provider>
  );
};

export default Home;
