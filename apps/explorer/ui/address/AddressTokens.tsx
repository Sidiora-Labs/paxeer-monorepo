import { Box, Flex } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import React from 'react';

import type { PaginationParams } from 'ui/shared/pagination/types';

import { route } from 'nextjs/routes';

import config from 'configs/app';
import useIsMounted from 'lib/hooks/useIsMounted';
import getQueryParamString from 'lib/router/getQueryParamString';
import { ADDRESS_TOKEN_BALANCE_ERC_20 } from 'stubs/address';
import { generateListStub } from 'stubs/utils';
import { Link } from 'toolkit/chakra/link';
import RoutedTabs from 'toolkit/components/RoutedTabs/RoutedTabs';
import useQueryWithPages from 'ui/shared/pagination/useQueryWithPages';
import { formatScanTableCount, TableCard } from 'ui/shared/scan';

import AddressCollections from './tokens/AddressCollections';
import AddressNftDisplayTypeRadio from './tokens/AddressNftDisplayTypeRadio';
import AddressNFTs from './tokens/AddressNFTs';
import AddressNftTypeFilter from './tokens/AddressNftTypeFilter';
import ERC20Tokens from './tokens/ERC20Tokens';
import TokenBalances from './tokens/TokenBalances';
import useAddressNftQuery from './tokens/useAddressNftQuery';
import useAddressRows from './useAddressRows';

type Props = {
  shouldRender?: boolean;
  isQueryEnabled?: boolean;
  tokensCount?: number;
};

const AddressTokens = ({ shouldRender = true, isQueryEnabled = true, tokensCount }: Props) => {
  const router = useRouter();
  const isMounted = useIsMounted();

  const scrollRef = React.useRef<HTMLDivElement>(null);

  const tab = getQueryParamString(router.query.tab);
  const hash = getQueryParamString(router.query.hash);
  const isNftTab = [ 'tokens_nfts', 'tokens_nfts_collection', 'tokens_nfts_list' ].includes(tab);

  // on address details we have tokens requests for all token types, separately
  // react query can behave unexpectedly, when it already has data for ERC-20 (string type)
  // and we fetch it again with the array type
  // so if it's just one token type, we heed to keep it a string for queries compatibility
  const tokenTypesFilter = config.chain.additionalTokenTypes.length > 0 ? [ 'ERC-20', ...config.chain.additionalTokenTypes.map(item => item.id) ] : 'ERC-20';

  const erc20Query = useQueryWithPages({
    resourceName: 'general:address_tokens',
    pathParams: { hash },
    filters: { type: tokenTypesFilter },
    scrollRef,
    options: {
      enabled: isQueryEnabled && !isNftTab,
      refetchOnMount: false,
      placeholderData: generateListStub<'general:address_tokens'>(ADDRESS_TOKEN_BALANCE_ERC_20, 10, { next_page_params: null }),
    },
  });

  const { nftsQuery, collectionsQuery, displayType: nftDisplayType, tokenTypes: nftTokenTypes, onDisplayTypeChange, onTokenTypesChange } = useAddressNftQuery({
    scrollRef,
    enabled: isQueryEnabled && isNftTab,
    addressHash: hash,
  });

  const rows = useAddressRows(erc20Query.data?.items, erc20Query.pagination);

  if (!isMounted || !shouldRender) {
    return null;
  }

  const hasActiveFilters = Boolean(nftTokenTypes?.length);

  let pagination: PaginationParams | undefined;

  if (isNftTab) {
    pagination = nftDisplayType === 'list' ? nftsQuery.pagination : collectionsQuery.pagination;
  } else {
    pagination = erc20Query.pagination;
  }

  const hasNftData =
    (!nftsQuery.isPlaceholderData && nftsQuery.data?.items.length) ||
    (!collectionsQuery.isPlaceholderData && collectionsQuery.data?.items.length);

  const viewAllRow = (
    <Flex
      data-view-all
      justifyContent="center"
      alignItems="center"
      px={ 4 }
      py={ 3 }
      borderTopWidth="1px"
      borderStyle="solid"
      borderColor="border.divider"
    >
      <Link href={ route({ pathname: '/tokens' }) } textStyle="xs" fontWeight="500" textTransform="uppercase">
        View all tokens →
      </Link>
    </Flex>
  );

  const countTitle = tokensCount !== undefined ?
    formatScanTableCount({
      kind: tokensCount === 51 ? 'more_than' : 'total',
      value: tokensCount === 51 ? 50 : tokensCount,
      itemsName: 'token balances',
    }) :
    `${ rows.items?.length ?? 0 } visible token balances`;

  const nftItemsNum = nftDisplayType === 'list' ? nftsQuery.data?.items.length : collectionsQuery.data?.items.length;
  const nftTitle = pagination.isLoading ? 'NFTs' : `${ (nftItemsNum ?? 0).toLocaleString() } visible ${ nftDisplayType === 'list' ? 'NFTs' : 'collections' }`;

  const nftActions = (
    <>
      { (hasNftData || hasActiveFilters) && (
        <AddressNftDisplayTypeRadio value={ nftDisplayType } onChange={ onDisplayTypeChange }/>
      ) }
      { (hasNftData || hasActiveFilters) && (
        <AddressNftTypeFilter value={ nftTokenTypes } onChange={ onTokenTypesChange }/>
      ) }
    </>
  );

  const tabs = [
    {
      id: [ 'tokens_erc20', 'tokens', 'portfolio' ],
      title: [
        `${ config.chain.tokenStandard }-20`,
        ...config.chain.additionalTokenTypes.map((item) => item.name),
      ].join(' & '),
      component: (
        <TableCard
          summary={ erc20Query.isPlaceholderData ? 'Token balances' : countTitle }
          pagination={ rows.pagination }
          pageSize={ rows.pageSize }
        >
          <ERC20Tokens
            items={ rows.items }
            isLoading={ erc20Query.isPlaceholderData }
            isError={ erc20Query.isError }
          />
          { Boolean(rows.items?.length) && viewAllRow }
        </TableCard>
      ),
    },
    {
      id: [ 'tokens_nfts', 'tokens_nfts_collection', 'tokens_nfts_list' ],
      title: 'NFTs',
      component: (
        <TableCard
          summary={ nftTitle }
          actions={ isNftTab ? nftActions : null }
          pagination={ pagination }
        >
          { nftDisplayType === 'list' ?
            <AddressNFTs inCard tokensQuery={ nftsQuery } tokenTypes={ nftTokenTypes } onTokenTypesChange={ onTokenTypesChange }/> : (
              <AddressCollections
                inCard
                collectionsQuery={ collectionsQuery }
                address={ hash }
                tokenTypes={ nftTokenTypes }
                onTokenTypesChange={ onTokenTypesChange }
              />
            ) }
          { Boolean(nftItemsNum) && viewAllRow }
        </TableCard>
      ),
    },
  ];

  return (
    <>
      <TokenBalances/>
      { /* should stay before tabs to scroll up with pagination */ }
      <Box mt={ 3 } ref={ scrollRef }></Box>
      <RoutedTabs
        tabs={ tabs }
        displayMode="entity"
        variant="pill"
        size="sm"
      />
    </>
  );
};

export default AddressTokens;
