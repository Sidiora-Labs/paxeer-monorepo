import { chakra, Flex } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import React from 'react';

import type { TabItemRegular } from 'toolkit/components/AdaptiveTabs/types';

import { route, routeParams } from 'nextjs/routes';

import config from 'configs/app';
import { useMultichainContext } from 'lib/contexts/multichain';
import throwOnAbsentParamError from 'lib/errors/throwOnAbsentParamError';
import throwOnResourceLoadError from 'lib/errors/throwOnResourceLoadError';
import getQueryParamString from 'lib/router/getQueryParamString';
import { Link } from 'toolkit/chakra/link';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { ContentLoader } from 'toolkit/components/loaders/ContentLoader';
import RoutedTabs from 'toolkit/components/RoutedTabs/RoutedTabs';
import AddressQrCode from 'ui/address/details/AddressQrCode';
import BlockCeloEpochTag from 'ui/block/BlockCeloEpochTag';
import BlockDeposits from 'ui/block/BlockDeposits';
import BlockDetails from 'ui/block/BlockDetails';
import { missingBlockText, parseBlockHeight } from 'ui/block/blockHeight';
import BlockInternalTxs from 'ui/block/BlockInternalTxs';
import BlockTransactions from 'ui/block/BlockTransactions';
import BlockWithdrawals from 'ui/block/BlockWithdrawals';
import useBlockBlobTxsQuery from 'ui/block/useBlockBlobTxsQuery';
import useBlockDepositsQuery from 'ui/block/useBlockDepositsQuery';
import useBlockInternalTxsQuery from 'ui/block/useBlockInternalTxsQuery';
import useBlockQuery from 'ui/block/useBlockQuery';
import useBlockTxsQuery from 'ui/block/useBlockTxsQuery';
import useBlockWithdrawalsQuery from 'ui/block/useBlockWithdrawalsQuery';
import ServiceDegradationWarning from 'ui/shared/alerts/ServiceDegradationWarning';
import AppError from 'ui/shared/AppError/AppError';
import BlockPendingUpdateAlert from 'ui/shared/block/BlockPendingUpdateAlert';
import CopyToClipboard from 'ui/shared/CopyToClipboard';
import * as BlockEntity from 'ui/shared/entities/block/BlockEntity';
import IconSvg from 'ui/shared/IconSvg';
import FooterPositionAnchor from 'ui/shared/layout/FooterPositionAnchor';
import NetworkExplorers from 'ui/shared/NetworkExplorers';
import { TitleRow } from 'ui/shared/scan';

type BlockTab = TabItemRegular;

const beaconChainFeature = config.features.beaconChain;
const apiDocsFeature = config.features.apiDocs;

const BlockPageContent = () => {
  const router = useRouter();
  const heightOrHash = getQueryParamString(router.query.height_or_hash);
  const tab = getQueryParamString(router.query.tab) || 'index';
  const multichainContext = useMultichainContext();

  const blockQuery = useBlockQuery({ heightOrHash });
  const blockTxsQuery = useBlockTxsQuery({ heightOrHash, blockQuery, tab });
  const blockWithdrawalsQuery = useBlockWithdrawalsQuery({ heightOrHash, blockQuery, tab });
  const blockDepositsQuery = useBlockDepositsQuery({ heightOrHash, blockQuery, tab });
  const blockBlobTxsQuery = useBlockBlobTxsQuery({ heightOrHash, blockQuery, tab });
  const blockInternalTxsQuery = useBlockInternalTxsQuery({ heightOrHash, blockQuery, tab });

  const tabs: Array<BlockTab> = React.useMemo(() => ([
    {
      id: 'index',
      title: 'Details',
      component: (
        <>
          <Flex rowGap={{ base: 1, lg: 2 }} css={{ '&:not(:empty)': { mb: 3 } }} flexDir="column">
            { blockQuery.isDegradedData && <ServiceDegradationWarning isLoading={ blockQuery.isPlaceholderData }/> }
            { blockQuery.data?.is_pending_update && <BlockPendingUpdateAlert/> }
          </Flex>
          <BlockDetails query={ blockQuery }/>
        </>
      ),
    },
    {
      id: 'txs',
      title: 'Transactions',
      component: (
        <>
          { blockTxsQuery.isDegradedData && <ServiceDegradationWarning isLoading={ blockTxsQuery.isPlaceholderData } mb={{ base: 3, lg: 6 }}/> }
          <BlockTransactions query={ blockTxsQuery } total={ blockQuery.data?.transactions_count }/>
        </>
      ),
    },
    {
      id: 'internal_txs',
      title: 'Internal txns',
      component: (
        <>
          { blockTxsQuery.isDegradedData && <ServiceDegradationWarning isLoading={ blockTxsQuery.isPlaceholderData } mb={{ base: 3, lg: 6 }}/> }
          <BlockInternalTxs query={ blockInternalTxsQuery } itemsCount={ blockQuery.data?.internal_transactions_count }/>
        </>
      ),
    },
    config.features.dataAvailability.isEnabled && blockQuery.data?.blob_transactions_count ?
      {
        id: 'blob_txs',
        title: 'Blob txns',
        component: (
          <BlockTransactions query={ blockBlobTxsQuery } total={ blockQuery.data?.blob_transactions_count }/>
        ),
      } : null,
    beaconChainFeature.isEnabled && !beaconChainFeature.withdrawalsOnly && Boolean(blockQuery.data?.beacon_deposits_count) ?
      {
        id: 'deposits',
        title: 'Deposits',
        component: (
          <>
            { blockDepositsQuery.isDegradedData && <ServiceDegradationWarning isLoading={ blockDepositsQuery.isPlaceholderData } mb={{ base: 3, lg: 6 }}/> }
            <BlockDeposits blockDepositsQuery={ blockDepositsQuery } itemsCount={ blockQuery.data?.beacon_deposits_count }/>
          </>
        ),
      } : null,
    config.features.beaconChain.isEnabled && Boolean(blockQuery.data?.withdrawals_count) ?
      {
        id: 'withdrawals',
        title: 'Withdrawals',
        component: (
          <>
            { blockWithdrawalsQuery.isDegradedData &&
              <ServiceDegradationWarning isLoading={ blockWithdrawalsQuery.isPlaceholderData } mb={{ base: 3, lg: 6 }}/> }
            <BlockWithdrawals blockWithdrawalsQuery={ blockWithdrawalsQuery } itemsCount={ blockQuery.data?.withdrawals_count }/>
          </>
        ),
      } : null,
  ].filter(Boolean) as Array<BlockTab>), [
    blockBlobTxsQuery, blockDepositsQuery, blockInternalTxsQuery, blockQuery, blockTxsQuery, blockWithdrawalsQuery,
  ]);

  const height = blockQuery.isPlaceholderData ? undefined : blockQuery.data?.height;
  const identifier = blockQuery.data?.hash ?? heightOrHash;
  const navigate = React.useCallback((number: number) => router.push(routeParams({
    pathname: '/block/[height_or_hash]',
    query: { height_or_hash: String(number) },
  }, multichainContext)), [ multichainContext, router ]);
  const previous = React.useCallback(() => height && navigate(height - 1), [ height, navigate ]);
  const next = React.useCallback(() => height !== undefined && navigate(height + 1), [ height, navigate ]);

  const missingHeight = blockQuery.isError && !blockQuery.isDegradedData && blockQuery.error.status === 404 &&
    parseBlockHeight(heightOrHash) !== undefined;
  const showCountdown = missingHeight && !blockQuery.isCheckingFallback && blockQuery.isFutureBlock;

  React.useEffect(() => {
    if (showCountdown) {
      void router.replace(routeParams({ pathname: '/block/countdown/[height]', query: { height: heightOrHash } }, multichainContext));
    }
  }, [ heightOrHash, multichainContext, router, showCountdown ]);

  throwOnAbsentParamError(heightOrHash);

  if (blockQuery.isPlaceholderData || (blockQuery.isError && blockQuery.isCheckingFallback) || showCountdown) {
    return <ContentLoader/>;
  }

  if (missingHeight) {
    return (
      <AppError
        missingBlock={{
          text: missingBlockText(heightOrHash, blockQuery.latestBlockHeight),
          href: route({ pathname: '/blocks' }, multichainContext),
        }}
      />
    );
  }

  throwOnResourceLoadError(blockQuery);

  const titleText = (() => {
    switch (blockQuery.data?.type) {
      case 'reorg':
        return 'Reorged block';

      case 'uncle':
        return 'Uncle block';

      default:
        return 'Block';
    }
  })();

  const apiEntry = apiDocsFeature.isEnabled ? (
    <Link href={ route({ pathname: '/api-docs' }, multichainContext) }
      borderWidth="1px" rounded="md" px={ 2 } h="32px" fontSize="12.5px" display="inline-flex" alignItems="center" data-api-entry>
      <IconSvg name="API" boxSize={ 4 } mr={ 1 }/>
      API
    </Link>
  ) : null;

  return (
    <FooterPositionAnchor>
      <TitleRow
        kind={ titleText }
        icon={ multichainContext?.chain ?
          <BlockEntity.Icon variant="heading" chain={ multichainContext.chain } isLoading={ blockQuery.isPlaceholderData }/> :
          <IconSvg name="block" boxSize={ 6 }/> }
        subject={ <Skeleton loading={ blockQuery.isPlaceholderData }>#{ height?.toLocaleString() ?? heightOrHash }</Skeleton> }
        actions={ (
          <>
            <CopyToClipboard text={ identifier } isLoading={ blockQuery.isPlaceholderData }/>
            <AddressQrCode hash={ identifier } dialogTitle="Block hash QR code" isLoading={ blockQuery.isPlaceholderData }/>
          </>
        ) }
        onPrevious={ height ? previous : undefined }
        onNext={ height !== undefined ? next : undefined }
      />
      <Flex align="center" wrap="wrap" gap={ 2 } css={{ '&:not(:empty)': { mt: 3 } }}>
        <BlockCeloEpochTag blockQuery={ blockQuery }/>
        <NetworkExplorers type="block" pathParam={ heightOrHash }/>
      </Flex>
      <chakra.div mt={ 8 } css={{ '& [role="tabpanel"]': { pt: 3 }, '& [role="tab"]': { flexShrink: 0 } }}>
        <RoutedTabs tabs={ tabs } displayMode="entity" defaultTabId="index" rightSlot={ apiEntry }/>
      </chakra.div>
    </FooterPositionAnchor>
  );
};

export default BlockPageContent;
