import { Box } from '@chakra-ui/react';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/router';
import React from 'react';
import { createPublicClient, erc721Abi, http, isAddress, zeroAddress } from 'viem';

import type { TabItemRegular } from 'toolkit/components/AdaptiveTabs/types';

import config from 'configs/app';
import useApiQuery from 'lib/api/useApiQuery';
import throwOnResourceLoadError from 'lib/errors/throwOnResourceLoadError';
import * as metadata from 'lib/metadata';
import getQueryParamString from 'lib/router/getQueryParamString';
import {
  TOKEN_INSTANCE,
  TOKEN_INFO_ERC_1155,
  getTokenInstanceTransfersStub,
  getTokenInstanceHoldersStub,
} from 'stubs/token';
import RoutedTabs from 'toolkit/components/RoutedTabs/RoutedTabs';
import TextAd from 'ui/shared/ad/TextAd';
import DetailedInfoSponsoredItem from 'ui/shared/DetailedInfo/DetailedInfoSponsoredItem';
import AddressEntity from 'ui/shared/entities/address/AddressEntity';
import useQueryWithPages from 'ui/shared/pagination/useQueryWithPages';
import { Footnote, SummaryCard, SummaryItem, TableCard } from 'ui/shared/scan';
import TokenHolders from 'ui/token/TokenHolders/TokenHolders';
import TokenTransfer from 'ui/token/TokenTransfer/TokenTransfer';
import { MetadataUpdateProvider } from 'ui/tokenInstance/contexts/metadataUpdate';
import TokenInstanceDetails from 'ui/tokenInstance/TokenInstanceDetails';
import TokenInstanceMetadata from 'ui/tokenInstance/TokenInstanceMetadata';
import TokenInstanceMetadataFetcher from 'ui/tokenInstance/TokenInstanceMetadataFetcher';
import TokenInstancePageTitle from 'ui/tokenInstance/TokenInstancePageTitle';

export type TokenTabs = 'token_transfers' | 'holders';

const TokenInstanceContent = () => {
  const router = useRouter();

  const hash = getQueryParamString(router.query.hash);
  const id = getQueryParamString(router.query.id);
  const tab = getQueryParamString(router.query.tab);

  const scrollRef = React.useRef<HTMLDivElement>(null);

  const tokenQuery = useApiQuery('general:token', {
    pathParams: { hash },
    queryOptions: {
      enabled: Boolean(hash && id),
      placeholderData: TOKEN_INFO_ERC_1155,
    },
  });

  const tokenInstanceQuery = useApiQuery('general:token_instance', {
    pathParams: { hash, id },
    queryOptions: {
      enabled: Boolean(hash && id),
      placeholderData: TOKEN_INSTANCE,
    },
  });

  const transfersCountQuery = useApiQuery('general:token_instance_transfers_count', {
    pathParams: { hash, id },
    queryOptions: {
      enabled: Boolean(hash && id),
    },
  });

  const transfersQuery = useQueryWithPages({
    resourceName: 'general:token_instance_transfers',
    pathParams: { hash, id },
    scrollRef,
    options: {
      enabled: Boolean(hash && id && (!tab || tab === 'token_transfers')),
      placeholderData: getTokenInstanceTransfersStub(tokenQuery.data?.type, null),
    },
  });

  const shouldFetchHolders =
    !tokenQuery.isPlaceholderData &&
    !tokenInstanceQuery.isPlaceholderData &&
    tokenInstanceQuery.data &&
    !tokenInstanceQuery.data.is_unique;

  const holdersQuery = useQueryWithPages({
    resourceName: 'general:token_instance_holders',
    pathParams: { hash, id },
    scrollRef,
    options: {
      enabled: Boolean(hash && tab === 'holders' && shouldFetchHolders),
      placeholderData: getTokenInstanceHoldersStub(tokenQuery.data?.type, null),
    },
  });

  const isLoading = tokenInstanceQuery.isPlaceholderData || tokenQuery.isPlaceholderData;

  React.useEffect(() => {
    if (tokenInstanceQuery.data && !tokenInstanceQuery.isPlaceholderData && tokenQuery.data && !tokenQuery.isPlaceholderData) {
      metadata.update(
        { pathname: '/token/[hash]/instance/[id]', query: { hash: tokenQuery.data.address_hash, id: tokenInstanceQuery.data.id } },
        { symbol_or_name: tokenQuery.data.symbol ?? tokenQuery.data.name ?? '' },
      );
    }
  }, [ tokenInstanceQuery.data, tokenInstanceQuery.isPlaceholderData, tokenQuery.data, tokenQuery.isPlaceholderData ]);

  const tabs: Array<TabItemRegular> = [
    {
      id: 'token_transfers',
      title: 'Token transfers',
      component: (
        <TokenTransfer
          transfersQuery={ transfersQuery }
          tokenId={ id }
          tokenQuery={ tokenQuery }
          tokenInstance={ tokenInstanceQuery.data }
          shouldRender={ !isLoading }
          transfersCount={ transfersCountQuery.data?.transfers_count }
        />
      ),
    },
    shouldFetchHolders ?
      {
        id: 'holders',
        title: 'Holders',
        component: <TokenHolders holdersQuery={ holdersQuery } token={ tokenQuery.data } shouldRender={ !isLoading }/>,
      } :
      undefined,
    { id: 'metadata', title: 'Metadata', component: (
      <TableCard summary="Metadata">
        <TokenInstanceMetadata
          data={ tokenInstanceQuery.data?.metadata }
          isPlaceholderData={ isLoading }
        />
      </TableCard>
    ) },
  ].filter(Boolean);

  const rpcUrl = config.chain.rpcUrls[0];
  const missingInstance = tokenInstanceQuery.error?.status === 404;
  const checkOwner = missingInstance && tokenQuery.data?.type === 'ERC-721' &&
    Boolean(rpcUrl) && isAddress(hash) && /^\d{1,78}$/.test(id);
  const owner = useQuery({
    queryKey: [ 'unindexed-erc721-owner', config.chain.id, hash, id ],
    enabled: checkOwner,
    retry: false,
    queryFn: () => createPublicClient({ transport: http(rpcUrl, { retryCount: 0 }) }).readContract({
      address: hash as `0x${ string }`,
      abi: erc721Abi,
      functionName: 'ownerOf',
      args: [ BigInt(id) ],
    }),
  });

  if (missingInstance && (tokenQuery.isPending || (checkOwner && owner.isPending))) {
    return <Box role="status">Checking token ownership...</Box>;
  }

  if (checkOwner && owner.isSuccess && owner.data !== zeroAddress) {
    return (
      <SummaryCard title={ `${ tokenQuery.data?.name || 'Token' } #${ id }` }>
        <SummaryItem label="Owner (on-chain)"><AddressEntity address={{ hash: owner.data }}/></SummaryItem>
        <SummaryItem label="Contract"><AddressEntity address={{ hash }}/></SummaryItem>
        <Footnote>This token is missing from the index. Metadata and transfer history are unavailable.</Footnote>
      </SummaryCard>
    );
  }

  throwOnResourceLoadError(tokenInstanceQuery);

  return (
    <MetadataUpdateProvider>
      <TokenInstancePageTitle
        isLoading={ isLoading }
        token={ tokenQuery.data }
        instance={ tokenInstanceQuery.data }
        hash={ hash }
      />

      <TokenInstanceDetails data={ tokenInstanceQuery?.data } isLoading={ isLoading } scrollRef={ scrollRef } token={ tokenQuery.data }/>

      { /* should stay before tabs to scroll up with pagination */ }
      <Box ref={ scrollRef } mt={ 8 } css={{ '& [role=tabpanel]': { pt: 3 } }}>
        <RoutedTabs
          tabs={ tabs }
          displayMode="entity"
          variant="pill"
          size="sm"
          isLoading={ isLoading }
        />
      </Box>
      <Box mt={ 4 }><Footnote>This page shows the ownership, transfers and metadata of a single token ID.</Footnote></Box>
      <Box mt={ 4 } overflowX="auto">
        <TextAd/>
        <DetailedInfoSponsoredItem isLoading={ isLoading }/>
      </Box>

      <TokenInstanceMetadataFetcher hash={ hash } id={ id }/>
    </MetadataUpdateProvider>
  );
};

export default React.memo(TokenInstanceContent);
