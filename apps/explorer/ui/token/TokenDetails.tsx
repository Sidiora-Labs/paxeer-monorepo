import { Box, chakra, Flex, Grid } from '@chakra-ui/react';
import type { UseQueryResult } from '@tanstack/react-query';
import { useRouter } from 'next/router';
import React, { useCallback } from 'react';

import type { TokenInfo, TokenVerifiedInfo as VerifiedInfo } from 'types/api/token';

import { route } from 'nextjs-routes';

import config from 'configs/app';
import type { ResourceError } from 'lib/api/resources';
import useApiQuery from 'lib/api/useApiQuery';
import { useMultichainContext } from 'lib/contexts/multichain';
import throwOnResourceLoadError from 'lib/errors/throwOnResourceLoadError';
import { formatHolders, formatMoney, formatPrice } from 'lib/formatMarket';
import { isConfidentialTokenType } from 'lib/token/tokenTypes';
import { TOKEN_COUNTERS } from 'stubs/token';
import { Link } from 'toolkit/chakra/link';
import { Skeleton } from 'toolkit/chakra/skeleton';
import type { TokenTabs } from 'ui/pages/Token';
import AppActionButton from 'ui/shared/AppActionButton/AppActionButton';
import useAppActionData from 'ui/shared/AppActionButton/useAppActionData';
import CopyToClipboard from 'ui/shared/CopyToClipboard';
import AddressEntity from 'ui/shared/entities/address/AddressEntity';
import { SummaryCard, SummaryItem } from 'ui/shared/scan';
import AssetValue from 'ui/shared/value/AssetValue';
import { getTokenChange } from 'ui/tokens/tokenChange';
import { TokenChangePercent } from 'ui/tokens/TokensTableItem';

import IncipioLink from './IncipioLink';
import TokenNftMarketplaces from './TokenNftMarketplaces';
import TokenVerifiedInfo from './TokenVerifiedInfo';

interface Props {
  verifiedInfoQuery?: UseQueryResult<VerifiedInfo, ResourceError<unknown>>;
  tokenQuery: UseQueryResult<TokenInfo, ResourceError<unknown>>;
}

const TokenDetails = ({ tokenQuery, verifiedInfoQuery }: Props) => {
  const router = useRouter();

  const hash = router.query.hash?.toString();

  const multichainContext = useMultichainContext();
  const chainSlug = multichainContext?.chain?.slug;

  const tokenCountersQuery = useApiQuery('general:token_counters', {
    pathParams: { hash },
    queryOptions: { enabled: Boolean(router.query.hash), placeholderData: TOKEN_COUNTERS },
  });

  const appActionData = useAppActionData(hash);

  const countersItem = useCallback((item: 'token_holders_count' | 'transfers_count') => {
    const itemValue = tokenCountersQuery.data?.[item];
    if (!itemValue) {
      return 'N/A';
    }
    if (itemValue === '0') {
      return item === 'token_holders_count' ?
        formatHolders(itemValue, tokenQuery.data?.circulating_market_cap, tokenQuery.data?.volume_24h) : itemValue;
    }

    const tab: TokenTabs = item === 'token_holders_count' ? 'holders' : 'token_transfers';

    return (
      <Link
        data-touch-inline
        css={{ '--touch-line-size': '1lh' }}
        href={ route(chainSlug ?
          { pathname: '/chain/[chain_slug]/token/[hash]', query: { hash: hash || '', tab, chain_slug: chainSlug } } :
          { pathname: '/token/[hash]', query: { hash: hash || '', tab } }) }
        shallow
        loading={ tokenCountersQuery.isPlaceholderData }
      >
        { Number(itemValue).toLocaleString() }
      </Link>
    );
  }, [ tokenCountersQuery.data, tokenCountersQuery.isPlaceholderData, chainSlug, hash, tokenQuery.data ]);

  throwOnResourceLoadError(tokenQuery);

  const {
    address_hash: addressHash,
    total_supply: totalSupply,
    decimals,
    symbol,
    type,
    zilliqa,
  } = tokenQuery.data || {};

  const overviewCard = (
    <SummaryCard title="Overview">
      { type && !isConfidentialTokenType(type) && (
        <SummaryItem label="Total supply">
          <AssetValue
            amount={ totalSupply }
            asset={ <chakra.span maxW="50%" overflow="hidden" textOverflow="ellipsis"> { symbol }</chakra.span> }
            accuracy={ 3 }
            decimals={ decimals ?? '0' }
            loading={ tokenQuery.isPlaceholderData }
            w="100%"
          />
        </SummaryItem>
      ) }

      <SummaryItem label="Holders">
        <Skeleton loading={ tokenCountersQuery.isPlaceholderData }>
          { countersItem('token_holders_count') }
        </Skeleton>
      </SummaryItem>

      <SummaryItem label="Transfers">
        <Skeleton loading={ tokenCountersQuery.isPlaceholderData }>
          { countersItem('transfers_count') }
        </Skeleton>
      </SummaryItem>
    </SummaryCard>
  );

  const data = tokenQuery.isPlaceholderData ? undefined : tokenQuery.data;
  const price = formatPrice(data?.exchange_rate);
  const marketCap = formatMoney(data?.circulating_market_cap);
  const volume = formatMoney(data?.volume_24h);
  const change = data && getTokenChange(data);
  const marketCard = (
    <SummaryCard title="Market">
      <IncipioLink token={ data }/>
      { price && (
        <SummaryItem label="Price">
          <Flex align="center" gap={ 2 }>
            { price }
            { change && <TokenChangePercent value={ change.toNumber() }/> }
          </Flex>
        </SummaryItem>
      ) }
      { marketCap && <SummaryItem label="Market cap">{ marketCap }</SummaryItem> }
      { volume && <SummaryItem label="Volume (24h)">{ volume }</SummaryItem> }
      { !price && !marketCap && !volume && (
        <Box color="text.muted">{ tokenQuery.isPlaceholderData ? 'Loading…' : 'No market data available.' }</Box>
      ) }
    </SummaryCard>
  );

  const otherInfoCard = (
    <SummaryCard title="Other Info">
      { addressHash && (
        <SummaryItem label={ decimals ? `Token contract (with ${ decimals } decimals)` : 'Token contract' }>
          <Flex alignItems="center" minW={ 0 } data-token-contract>
            <AddressEntity address={{ hash: addressHash }} isLoading={ tokenQuery.isPlaceholderData } truncation="constant_long" noCopy/>
            <CopyToClipboard text={ addressHash } isLoading={ tokenQuery.isPlaceholderData }/>
          </Flex>
        </SummaryItem>
      ) }

      { data?.filecoin_robust_address && <SummaryItem label="Robust address">{ data.filecoin_robust_address }</SummaryItem> }
      { verifiedInfoQuery?.data && (
        <SummaryItem label="Project links"><TokenVerifiedInfo verifiedInfoQuery={ verifiedInfoQuery }/></SummaryItem>
      ) }
      { zilliqa?.zrc2_address_hash && (
        <SummaryItem label="ZRC-2 address">
          <Skeleton loading={ tokenQuery.isPlaceholderData } display="inline-block">
            <AddressEntity address={{ hash: zilliqa.zrc2_address_hash }} isLoading={ tokenQuery.isPlaceholderData }/>
          </Skeleton>
        </SummaryItem>
      ) }

      { type !== 'ERC-20' && (
        <TokenNftMarketplaces
          hash={ hash }
          isLoading={ tokenQuery.isPlaceholderData }
          appActionData={ appActionData }
          source="NFT collection"
        />
      ) }

      { (type !== 'ERC-20' && config.UI.views.nft.marketplaces.length === 0 && appActionData) && (
        <SummaryItem label="Dapp">
          <AppActionButton data={ appActionData } height={ 'var(--chakra-spacing-7\\.5)' } source="NFT collection"/>
        </SummaryItem>
      ) }
    </SummaryCard>
  );

  return (
    <Grid
      data-token-details
      css={{ '& > *': { minH: '10rem' } }}
      templateColumns={{ base: 'minmax(0, 1fr)', lg: 'repeat(3, minmax(0, 1fr))' }}
      gap={ 3 }
      overflowWrap="anywhere"
    >
      { overviewCard }
      { marketCard }
      { otherInfoCard }
    </Grid>
  );
};

export default React.memo(TokenDetails);
