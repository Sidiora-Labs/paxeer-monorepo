import React from 'react';

import config from 'configs/app';
import { layerLabels } from 'lib/rollups/utils';
import { SocketProvider } from 'lib/socket/context';
import AdaptiveTabs from 'toolkit/components/AdaptiveTabs/AdaptiveTabs';
import LatestOptimisticDeposits from 'ui/home/latestDeposits/LatestOptimisticDeposits';
import LatestTxs from 'ui/home/LatestTxs';
import LatestWatchlistTxs from 'ui/home/LatestWatchlistTxs';
import LatestZetaChainCCTXs from 'ui/home/latestZetaChainCCTX/LatestZetaChainCCTXs';
import FallbackRpcIcon from 'ui/shared/fallbacks/FallbackRpcIcon';
import useAuth from 'ui/snippets/auth/useIsAuth';

import { useHomeRpcDataContext } from './fallbacks/rpcDataContext';
import HomeTableSection from './HomeTableSection';
import LatestCrossChainTxs from './latestCrossChainTxs/LatestCrossChainTxs';
import LatestArbitrumDeposits from './latestDeposits/LatestArbitrumDeposits';

const rollupFeature = config.features.rollup;
const zetachainFeature = config.features.zetachain;
const crossChainTxsFeature = config.features.crossChainTxs;

const Transactions = () => {

  const [ noticeTarget, setNoticeTarget ] = React.useState<HTMLDivElement | null>(null);
  const isAuth = useAuth();
  const rpcDataContext = useHomeRpcDataContext();
  const isRpcData = rpcDataContext.isEnabled && !rpcDataContext.isLoading && !rpcDataContext.isError && rpcDataContext.subscriptions.includes('latest-txs');

  const content = (() => {
    if ((rollupFeature.isEnabled && (rollupFeature.type === 'optimistic' || rollupFeature.type === 'arbitrum')) || isAuth || zetachainFeature.isEnabled) {
      const tabs = [
        zetachainFeature.isEnabled && {
          id: 'cctx',
          title: 'Cross-chain',
          component: (
            <SocketProvider url={ config.apis.zetachain?.socketEndpoint } name="zetachain">
              <LatestZetaChainCCTXs/>
            </SocketProvider>
          ),
        },
        { id: 'txn', title: zetachainFeature.isEnabled ? 'ZetaChain EVM' : 'Latest txn', component: <LatestTxs noticeTarget={ noticeTarget }/> },
        rollupFeature.isEnabled && rollupFeature.type === 'optimistic' &&
          { id: 'deposits', title: `Deposits (${ layerLabels.parent }→${ layerLabels.current } txn)`, component: <LatestOptimisticDeposits/> },
        rollupFeature.isEnabled && rollupFeature.type === 'arbitrum' &&
          { id: 'deposits', title: `Deposits (${ layerLabels.parent }→${ layerLabels.current } txn)`, component: <LatestArbitrumDeposits/> },
        isAuth && { id: 'watchlist', title: 'Watch list', component: <LatestWatchlistTxs/> },
      ].filter(Boolean);

      return <AdaptiveTabs tabs={ tabs } unmountOnExit={ false } listProps={{ px: 4, pt: 1, mb: 0 }}/>;
    }

    if (crossChainTxsFeature.isEnabled) {
      const tabs = [
        { id: 'txs', title: 'Txns', component: <LatestTxs noticeTarget={ noticeTarget }/> },
        { id: 'cross_chain_txs', title: 'Cross-chain txns', component: <LatestCrossChainTxs/> },
      ];

      return <AdaptiveTabs tabs={ tabs } unmountOnExit={ false } listProps={{ px: 4, pt: 1, mb: 0 }}/>;
    }

    return <LatestTxs noticeTarget={ noticeTarget }/>;
  })();

  return (
    <HomeTableSection
      title="Latest Transactions"
      stackNoteOnMobile
      note={ <div ref={ setNoticeTarget }/> }
      href={{ pathname: '/txs', query: zetachainFeature.isEnabled ? { tab: 'evm' } : undefined }}
      actions={ isRpcData ? <FallbackRpcIcon/> : undefined }
    >
      { content }
    </HomeTableSection>
  );
};

export default Transactions;
