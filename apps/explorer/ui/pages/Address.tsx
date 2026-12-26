import { Box, Flex } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import React from 'react';

import type { TabItemRegular } from 'toolkit/components/AdaptiveTabs/types';
import type { EntityTag } from 'ui/shared/EntityTags/types';

import { route } from 'nextjs/routes';

import config from 'configs/app';
import getCheckedSummedAddress from 'lib/address/getCheckedSummedAddress';
import { getIncipioPoolLabel } from 'lib/address/incipioPools';
import { getRegistryEntry, isRegistryName } from 'lib/address/registry';
import useAddressMetadataInfoQuery from 'lib/address/useAddressMetadataInfoQuery';
import useAddressMetadataInitUpdate from 'lib/address/useAddressMetadataInitUpdate';
import useIncipioPools from 'lib/address/useIncipioPools';
import useApiQuery from 'lib/api/useApiQuery';
import { useAddressClusters } from 'lib/clusters/useAddressClusters';
import useAddressProfileApiQuery from 'lib/hooks/useAddressProfileApiQuery';
import useIsSafeAddress from 'lib/hooks/useIsSafeAddress';
import getNetworkValidationActionText from 'lib/networks/getNetworkValidationActionText';
import getQueryParamString from 'lib/router/getQueryParamString';
import useEtherscanRedirects from 'lib/router/useEtherscanRedirects';
import { paxNames, legacyNamesEnabled } from 'lib/search/paxNames';
import useDomainActivity from 'lib/search/useDomainActivity';
import useSocketChannel from 'lib/socket/useSocketChannel';
import useSocketMessage from 'lib/socket/useSocketMessage';
import useFetchXStarScore from 'lib/xStarScore/useFetchXStarScore';
import { ADDRESS_TABS_COUNTERS } from 'stubs/address';
import { USER_OPS_ACCOUNT } from 'stubs/userOps';
import { Badge } from 'toolkit/chakra/badge';
import { Button } from 'toolkit/chakra/button';
import { Image } from 'toolkit/chakra/image';
import { Link } from 'toolkit/chakra/link';
import { PopoverBody, PopoverContent, PopoverRoot, PopoverTrigger } from 'toolkit/chakra/popover';
import RoutedTabs from 'toolkit/components/RoutedTabs/RoutedTabs';
import Address3rdPartyWidgets from 'ui/address/Address3rdPartyWidgets';
import useAddress3rdPartyWidgets from 'ui/address/address3rdPartyWidgets/useAddress3rdPartyWidgets';
import AddressAccountHistory from 'ui/address/AddressAccountHistory';
import AddressAdvancedFilterLink from 'ui/address/AddressAdvancedFilterLink';
import AddressAnalytics from 'ui/address/AddressAnalytics';
import AddressBlocksValidated from 'ui/address/AddressBlocksValidated';
import AddressCoinBalance from 'ui/address/AddressCoinBalance';
import AddressContract from 'ui/address/AddressContract';
import AddressDeposits from 'ui/address/AddressDeposits';
import AddressDetails from 'ui/address/AddressDetails';
import AddressEpochRewards from 'ui/address/AddressEpochRewards';
import AddressInternalTxs from 'ui/address/AddressInternalTxs';
import AddressLogs from 'ui/address/AddressLogs';
import AddressMud from 'ui/address/AddressMud';
import AddressMultichainInfoButton from 'ui/address/AddressMultichainInfoButton';
import AddressTokens from 'ui/address/AddressTokens';
import AddressTokenTransfers, { ADDRESS_TOKEN_TRANSFERS_TAB_IDS } from 'ui/address/AddressTokenTransfers';
import AddressTxs, { ADDRESS_TXS_TAB_IDS } from 'ui/address/AddressTxs';
import AddressUserOps from 'ui/address/AddressUserOps';
import AddressWithdrawals from 'ui/address/AddressWithdrawals';
import AddressClusters from 'ui/address/clusters/AddressClusters';
import useContractPage from 'ui/address/contract/useContractPage';
import { CONTRACT_TAB_IDS } from 'ui/address/contract/utils';
import AddressAlerts from 'ui/address/details/AddressAlerts';
import AddressFavoriteButton from 'ui/address/details/AddressFavoriteButton';
import AddressQrCode from 'ui/address/details/AddressQrCode';
import AddressEnsDomains from 'ui/address/ensDomains/AddressEnsDomains';
import SolidityscanReport from 'ui/address/SolidityscanReport';
import useAddressCountersQuery from 'ui/address/utils/useAddressCountersQuery';
import useAddressQuery from 'ui/address/utils/useAddressQuery';
import useCheckAddressFormat from 'ui/address/utils/useCheckAddressFormat';
import useCheckDomainNameParam from 'ui/address/utils/useCheckDomainNameParam';
import AccountActionsMenu from 'ui/shared/AccountActionsMenu/AccountActionsMenu';
import TextAd from 'ui/shared/ad/TextAd';
import AddressAddToWallet from 'ui/shared/address/AddressAddToWallet';
import AddressEntity from 'ui/shared/entities/address/AddressEntity';
import AddressIdenticon from 'ui/shared/entities/address/AddressIdenticon';
import EnsEntity from 'ui/shared/entities/ens/EnsEntity';
import EntityTags from 'ui/shared/EntityTags/EntityTags';
import formatUserTags from 'ui/shared/EntityTags/formatUserTags';
import sortEntityTags from 'ui/shared/EntityTags/sortEntityTags';
import IconSvg from 'ui/shared/IconSvg';
import NetworkExplorers from 'ui/shared/NetworkExplorers';
import { ChipsRow, Footnote, TitleRow } from 'ui/shared/scan';

const TOKEN_TABS = [ 'tokens_erc20', 'tokens_nfts', 'tokens_nfts_collection', 'tokens_nfts_list' ];
const PREDEFINED_TAG_PRIORITY = 100;
const FHE_TOOLTIP_DESCRIPTION = 'This contract uses Fully Homomorphic Encryption (FHE) to encrypt on-chain data. ' +
    'Inputs and most outputs are intentionally hidden, while computations are verified on-chain.';

const txInterpretation = config.features.txInterpretation;
const addressProfileAPIFeature = config.features.addressProfileAPI;
const xScoreFeature = config.features.xStarScore;
const nameServicesFeature = config.features.nameServices;
const beaconChainFeature = config.features.beaconChain;
const apiDocsFeature = config.features.apiDocs;

const AddressPageContent = () => {
  const router = useRouter();

  const hash = getQueryParamString(router.query.hash);

  const { isLoading: checkDomainName, resolved } = useCheckDomainNameParam(hash);
  const checkAddressFormat = useCheckAddressFormat(hash);

  useEtherscanRedirects();

  const areQueriesEnabled = !checkDomainName && !checkAddressFormat;
  const account = useAddressQuery({ hash, isEnabled: areQueriesEnabled });
  const namesEnabled = Boolean(hash) && areQueriesEnabled && nameServicesFeature.isEnabled && nameServicesFeature.ens.isEnabled;
  const reverse = useApiQuery('bens:address_domain', {
    pathParams: { address: hash },
    queryParams: { protocols: [ 'pax' ] },
    queryOptions: { enabled: namesEnabled && paxNames, gcTime: 0 },
  });
  const primary = reverse.isSuccess && !reverse.isFetching ? reverse.data.domain : undefined;
  const confirmed = primary?.protocol?.id === 'pax' && primary.resolved_address?.hash.toLowerCase() === hash.toLowerCase() ?
    primary : undefined;

  const activity = useDomainActivity(confirmed);
  const alias = useDomainActivity(resolved);
  const showAlias = resolved && alias.active === false && resolved.name !== confirmed?.name;

  // The general address response may still have the previous holder's name.
  const addressQuery = React.useMemo(() => account.data && !legacyNamesEnabled ? {
    ...account,
    data: { ...account.data, ens_domain_name: activity.active === undefined ? null : confirmed?.name ?? null },
  } : account, [ account, confirmed, activity.active ]);
  const { addressData, contractQuery, twin, hideProxy } = useContractPage(
    hash, getQueryParamString(router.query.tab), areQueriesEnabled, addressQuery.isPlaceholderData ? undefined : addressQuery.data,
  );
  useIncipioPools();
  const registryEntry = getRegistryEntry(hash, Boolean(addressQuery.data?.is_contract));
  const poolLabel = getIncipioPoolLabel(hash);

  const addressTabsCountersQuery = useApiQuery('general:address_tabs_counters', {
    pathParams: { hash },
    queryOptions: {
      enabled: areQueriesEnabled && Boolean(hash),
      placeholderData: ADDRESS_TABS_COUNTERS,
    },
  });

  const addressCounters = useAddressCountersQuery({
    hash,
    isLoading: addressQuery.isPlaceholderData,
    isDegradedData: addressQuery.isDegradedData,
  });

  // The aggregate can omit a contract's creation. The tab returns an exact count only up to 50.
  const tabTransactions = addressTabsCountersQuery.data?.transactions_count;
  const countersQuery = !addressTabsCountersQuery.isPlaceholderData && tabTransactions && tabTransactions <= 50 &&
    addressCounters.isSuccess && addressCounters.data.transactions_count === '0' ?
    { ...addressCounters, data: { ...addressCounters.data, transactions_count: String(tabTransactions) } } :
    addressCounters;

  const userOpsAccountQuery = useApiQuery('general:user_ops_account', {
    pathParams: { hash },
    queryOptions: {
      enabled: areQueriesEnabled && Boolean(hash) && config.features.userOps.isEnabled,
      placeholderData: USER_OPS_ACCOUNT,
    },
  });

  const mudTablesCountQuery = useApiQuery('general:mud_tables_count', {
    pathParams: { hash },
    queryOptions: {
      enabled: config.features.mudFramework.isEnabled && areQueriesEnabled && Boolean(hash),
      placeholderData: 10,
    },
  });

  const addressesForMetadataQuery = React.useMemo(() => ([ hash ].filter(Boolean)), [ hash ]);
  const addressMetadataQuery = useAddressMetadataInfoQuery(addressesForMetadataQuery, areQueriesEnabled);
  const hasServiceExchangeTag = [
    ...(addressQuery.data?.public_tags || []),
    ...(addressQuery.data?.private_tags || []),
    ...(addressMetadataQuery.data?.addresses?.[hash.toLowerCase()]?.tags || []),
  ].some(tag => /\bexchange$/i.test(('display_name' in tag ? tag.display_name : tag.name).trim()));
  const userPropfileApiQuery = useAddressProfileApiQuery(hash, addressProfileAPIFeature.isEnabled && areQueriesEnabled);

  const addressEnsDomainsQuery = useApiQuery('bens:addresses_lookup', {
    queryParams: {
      address: hash,
      protocols: nameServicesFeature.isEnabled && nameServicesFeature.ens.isEnabled ? nameServicesFeature.ens.protocols : undefined,
      resolved_to: true,
      owned_by: true,
      only_active: true,
      order: 'ASC',
    },
    queryOptions: {
      enabled: namesEnabled,
      gcTime: 0,
    },
  });
  const addressMainDomain = confirmed ?? (!addressQuery.isPlaceholderData ?
    addressEnsDomainsQuery.data?.items.find((domain) => domain.name === addressQuery.data?.ens_domain_name) :
    undefined);

  const addressClustersQuery = useAddressClusters(hash, areQueriesEnabled);

  const addressType = addressQuery.data?.is_contract && addressQuery.data?.proxy_type !== 'eip7702' ? 'contract' : 'eoa';
  const address3rdPartyWidgets = useAddress3rdPartyWidgets(addressType, addressQuery.isPlaceholderData, areQueriesEnabled);

  const isLoading = addressQuery.isPlaceholderData;
  const isTabsLoading =
    isLoading ||
    addressTabsCountersQuery.isPlaceholderData ||
    (address3rdPartyWidgets.isEnabled && address3rdPartyWidgets.configQuery.isPlaceholderData) ||
    (config.features.userOps.isEnabled && userOpsAccountQuery.isPlaceholderData) ||
    (config.features.mudFramework.isEnabled && mudTablesCountQuery.isPlaceholderData);

  const handleFetchedBytecodeMessage = React.useCallback(() => {
    addressQuery.refetch();
  }, [ addressQuery ]);

  const channel = useSocketChannel({
    topic: `addresses:${ hash?.toLowerCase() }`,
    isDisabled: isTabsLoading || addressQuery.isDegradedData || Boolean(addressQuery.data?.is_contract),
  });
  useSocketMessage({
    channel,
    event: 'fetched_bytecode',
    handler: handleFetchedBytecodeMessage,
  });

  useAddressMetadataInitUpdate({
    address: hash,
    counters: countersQuery.data,
    isEnabled: !countersQuery.isPlaceholderData && !countersQuery.isDegradedData,
  });

  const isSafeAddress = useIsSafeAddress(!addressQuery.isPlaceholderData && addressQuery.data?.is_contract ? addressQuery.data.hash : undefined);

  const xStarQuery = useFetchXStarScore({ hash });

  const counters = !countersQuery.isPlaceholderData && !countersQuery.isDegradedData ? countersQuery.data : undefined;
  const tabs: Array<TabItemRegular> = React.useMemo(() => {
    return [
      {
        id: 'txs',
        title: 'Transactions',
        count: config.features.paxeerXLists.isEnabled && !Number(addressTabsCountersQuery.data?.transactions_count) ?
          undefined : addressTabsCountersQuery.data?.transactions_count,
        component: (
          <AddressTxs
            shouldRender={ !isTabsLoading }
            isQueryEnabled={ areQueriesEnabled }
            txsCount={ counters?.transactions_count ? Number(counters.transactions_count) : undefined }
          />
        ),
        subTabs: ADDRESS_TXS_TAB_IDS,
      },
      {
        id: 'internal_txns',
        title: 'Internal transactions',
        count: addressTabsCountersQuery.data?.internal_transactions_count,
        component: (
          <AddressInternalTxs
            shouldRender={ !isTabsLoading }
            isQueryEnabled={ areQueriesEnabled }
            internalTxsCount={ addressTabsCountersQuery.data?.internal_transactions_count ?? undefined }
          />
        ),
      },
      {
        id: 'token_transfers',
        title: 'Token transfers',
        count: addressTabsCountersQuery.data?.token_transfers_count,
        component: (
          <AddressTokenTransfers
            shouldRender={ !isTabsLoading }
            isQueryEnabled={ areQueriesEnabled }
            transfersCount={ counters?.token_transfers_count ? Number(counters.token_transfers_count) : undefined }
          />
        ),
        subTabs: ADDRESS_TOKEN_TRANSFERS_TAB_IDS,
      },
      {
        id: 'tokens',
        title: 'Tokens',
        count: addressTabsCountersQuery.data?.token_balances_count,
        component: (
          <AddressTokens
            shouldRender={ !isTabsLoading }
            isQueryEnabled={ areQueriesEnabled }
            tokensCount={ addressTabsCountersQuery.data?.token_balances_count ?? undefined }
          />
        ),
        subTabs: TOKEN_TABS,
      },
      addressQuery.data?.is_contract ? {
        id: 'contract',
        title: () => {
          const tabName = addressQuery.data.proxy_type === 'eip7702' ? 'Code' : 'Contract';

          if (!hideProxy && (addressQuery.data.is_verified || twin)) {
            return (
              <>
                <span>{ tabName }</span>
                <IconSvg name="status/success" boxSize={ 'var(--chakra-spacing-3\\.5)' } color="positive"/>
              </>
            );
          }

          return tabName;
        },
        component: (
          <AddressContract
            inCard
            addressData={ addressData }
            mainContractQuery={ contractQuery }
            isLoading={ isTabsLoading }
            hasMudTab={ Boolean(config.features.mudFramework.isEnabled && mudTablesCountQuery.data && mudTablesCountQuery.data > 0) }
          />
        ),
        subTabs: CONTRACT_TAB_IDS,
      } : undefined,
      config.features.mudFramework.isEnabled && mudTablesCountQuery.data && mudTablesCountQuery.data > 0 && {
        id: 'mud',
        title: 'MUD',
        count: mudTablesCountQuery.data,
        component: <AddressMud shouldRender={ !isTabsLoading } isQueryEnabled={ areQueriesEnabled }/>,
      },
      txInterpretation.isEnabled && txInterpretation.provider === 'noves' ?
        {
          id: 'account_history',
          title: 'Account history',
          component: <AddressAccountHistory shouldRender={ !isTabsLoading } isQueryEnabled={ areQueriesEnabled }/>,
        } :
        undefined,
      config.features.userOps.isEnabled && Boolean(userOpsAccountQuery.data?.total_ops) ?
        {
          id: 'user_ops',
          title: 'User operations',
          count: userOpsAccountQuery.data?.total_ops,
          component: <AddressUserOps shouldRender={ !isTabsLoading } isQueryEnabled={ areQueriesEnabled }/>,
        } :
        undefined,
      beaconChainFeature.isEnabled && !beaconChainFeature.withdrawalsOnly && addressTabsCountersQuery.data?.beacon_deposits_count ?
        {
          id: 'deposits',
          title: 'Deposits',
          count: addressTabsCountersQuery.data?.beacon_deposits_count,
          component: <AddressDeposits shouldRender={ !isTabsLoading } isQueryEnabled={ areQueriesEnabled }/>,
        } :
        undefined,
      config.features.beaconChain.isEnabled && addressTabsCountersQuery.data?.withdrawals_count ?
        {
          id: 'withdrawals',
          title: 'Withdrawals',
          count: addressTabsCountersQuery.data?.withdrawals_count,
          component: <AddressWithdrawals shouldRender={ !isTabsLoading } isQueryEnabled={ areQueriesEnabled }/>,
        } :
        undefined,
      addressTabsCountersQuery.data?.celo_election_rewards_count ? {
        id: 'epoch_rewards',
        title: 'Epoch rewards',
        count: addressTabsCountersQuery.data?.celo_election_rewards_count,
        component: <AddressEpochRewards shouldRender={ !isTabsLoading } isQueryEnabled={ areQueriesEnabled }/>,
      } : undefined,
      {
        id: 'coin_balance_history',
        title: 'Coin balance history',
        component: <AddressCoinBalance shouldRender={ !isTabsLoading } isQueryEnabled={ areQueriesEnabled }/>,
      },
      addressTabsCountersQuery.data?.validations_count ?
        {
          id: 'blocks_validated',
          title: `Blocks ${ getNetworkValidationActionText() }`,
          count: addressTabsCountersQuery.data?.validations_count,
          component: <AddressBlocksValidated shouldRender={ !isTabsLoading } isQueryEnabled={ areQueriesEnabled }/>,
        } :
        undefined,
      addressTabsCountersQuery.data?.logs_count ?
        {
          id: 'logs',
          title: 'Logs',
          count: addressTabsCountersQuery.data?.logs_count,
          component: <AddressLogs shouldRender={ !isTabsLoading } isQueryEnabled={ areQueriesEnabled }/>,
        } :
        undefined,
      (address3rdPartyWidgets.isEnabled && address3rdPartyWidgets.items.length > 0) ? {
        id: 'widgets',
        title: 'Widgets',
        count: address3rdPartyWidgets.items.length,
        component: (
          <Address3rdPartyWidgets
            addressType={ addressType }
            isLoading={ addressQuery.isPlaceholderData }
            shouldRender={ !isTabsLoading }
            isQueryEnabled={ areQueriesEnabled }
            showAll
          />
        ),
      } : undefined,
    ].filter(Boolean);
  }, [
    addressQuery,
    addressData,
    contractQuery,
    twin,
    hideProxy,
    addressTabsCountersQuery.data,
    counters,
    userOpsAccountQuery.data,
    isTabsLoading,
    areQueriesEnabled,
    mudTablesCountQuery.data,
    address3rdPartyWidgets,
    addressType,
  ]);

  // Keep links to the old group landing pages pointing at their first section.
  const firstExtra = tabs.find(({ id }) => ![
    'txs', 'internal_txns', 'tokens', 'coin_balance_history', 'token_transfers', 'contract',
  ].includes(String(id)));
  const entityTabs: Array<TabItemRegular> = tabs.map((tab) => {
    const aliases: Array<string> = [];
    if (tab.id === 'txs') {
      aliases.push('overview', 'history');
    } else if (tab.id === 'tokens') {
      aliases.push('portfolio');
    } else if (tab === firstExtra) {
      aliases.push('more');
    }
    const subTabs = [ ...tab.subTabs ?? [], ...aliases ];
    // The tab counters endpoint uses 51 to mean more than 50.
    const title = tab.title;
    if (!isTabsLoading && tab.count === 51 && typeof title === 'string') {
      return { ...tab, subTabs, count: undefined, title: () => <>{ title }<span data-tab-count>(50+)</span></> };
    }
    return { ...tab, subTabs, count: isTabsLoading ? undefined : tab.count };
  });
  entityTabs.push({
    id: 'analytics',
    title: 'Analytics',
    component: <AddressAnalytics addressQuery={ addressQuery } countersQuery={ countersQuery }/>,
  });

  const usernameApiTag = userPropfileApiQuery.data?.user_profile?.username;

  const registryTag = React.useMemo(() => {
    if (!registryEntry) return;
    if (registryEntry.kind !== 'exchange') {
      return {
        slug: registryEntry.kind, name: registryEntry.entity, tagType: 'custom' as const, ordinal: 1000,
        meta: { bgColor: 'badge.blue.bg', textColor: 'badge.blue.fg' },
      };
    }
    if (hasServiceExchangeTag) return;
    return {
      slug: 'exchange', name: 'Exchange', tagType: 'custom' as const, ordinal: 1000,
      meta: { bgColor: 'green.subtle', textColor: 'green.fg' },
    };
  }, [ registryEntry, hasServiceExchangeTag ]);

  const tags: Array<EntityTag> = React.useMemo(() => {
    return [
      registryTag,
      ...(addressQuery.data?.public_tags?.map((tag) => {
        const isFhe = tag.label.toLowerCase() === 'fhe' || tag.display_name.toLowerCase() === 'fhe';
        return {
          slug: tag.label,
          name: tag.display_name,
          tagType: 'custom' as const,
          ordinal: -1,
          meta: isFhe ? {
            tooltipDescription: FHE_TOOLTIP_DESCRIPTION,
          } : undefined,
        };
      }) || []),
      addressQuery.data?.celo?.account ? {
        slug: 'celo-account',
        name: 'Celo account',
        tagType: 'custom' as const,
        ordinal: PREDEFINED_TAG_PRIORITY,
        meta: {
          bgColor: 'warningSoft',
          textColor: 'warning',
        },
      } : undefined,
      !addressQuery.data?.is_contract ? {
        slug: 'eoa', name: 'EOA', tagType: 'custom' as const,
        ordinal: registryEntry ? -2 : PREDEFINED_TAG_PRIORITY,
      } : undefined,
      config.features.validators.isEnabled && addressQuery.data?.has_validated_blocks ?
        { slug: 'validator', name: 'Validator', tagType: 'custom' as const, ordinal: PREDEFINED_TAG_PRIORITY } :
        undefined,
      addressData?.implementations?.length && addressData?.proxy_type !== 'eip7702' ?
        { slug: 'proxy', name: 'Proxy', tagType: 'custom' as const, ordinal: PREDEFINED_TAG_PRIORITY } :
        undefined,
      addressData?.implementations?.length && addressData?.proxy_type === 'eip7702' ?
        { slug: 'eip7702', name: 'EOA+code', tagType: 'custom' as const, ordinal: PREDEFINED_TAG_PRIORITY } :
        undefined,
      addressQuery.data?.token ? { slug: 'token', name: 'Token', tagType: 'custom' as const, ordinal: PREDEFINED_TAG_PRIORITY } : undefined,
      isSafeAddress ? { slug: 'safe', name: 'Multisig: Safe', tagType: 'custom' as const, ordinal: -10 } : undefined,
      addressProfileAPIFeature.isEnabled && usernameApiTag ? {
        slug: 'username_api',
        name: usernameApiTag,
        tagType: 'custom' as const,
        ordinal: 11,
        meta: {
          tagIcon: addressProfileAPIFeature.tagIcon,
          bgColor: addressProfileAPIFeature.tagBgColor,
          textColor: addressProfileAPIFeature.tagTextColor,
          tagUrl: addressProfileAPIFeature.tagLinkTemplate ? addressProfileAPIFeature.tagLinkTemplate.replace('{username}', usernameApiTag) : undefined,
        },
      } : undefined,
      config.features.userOps.isEnabled && userOpsAccountQuery.data ?
        { slug: 'user_ops_acc', name: 'Smart contract wallet', tagType: 'custom' as const, ordinal: PREDEFINED_TAG_PRIORITY } :
        undefined,
      config.features.mudFramework.isEnabled && mudTablesCountQuery.data ?
        { slug: 'mud', name: 'MUD World', tagType: 'custom' as const, ordinal: PREDEFINED_TAG_PRIORITY } :
        undefined,
      ...formatUserTags(addressQuery.data),
      ...(addressMetadataQuery.data?.addresses?.[hash.toLowerCase()]?.tags.filter(tag =>
        tag.tagType !== 'note' && !(registryEntry && tag.tagType === 'name'),
      ) || []),
      !addressQuery.data?.is_contract && xScoreFeature.isEnabled && xStarQuery.data?.data.level ?
        {
          slug: 'xstar',
          name: `XHS ${ xStarQuery.data.data.level } level`,
          tagType: 'custom' as const,
          ordinal: 12,
          meta: {
            tooltipTitle: 'XStar humanity levels',
            tooltipDescription:
              'XStar looks for off-chain information about an address and interpret it as a XHS score. Different score means different humanity levels.',
            tooltipUrl: xScoreFeature.url,
          },
        } :
        undefined,
    ].filter(Boolean).sort(sortEntityTags);
  }, [
    addressMetadataQuery.data,
    addressQuery.data,
    hash,
    registryEntry,
    registryTag,
    addressData,
    isSafeAddress,
    userOpsAccountQuery.data,
    mudTablesCountQuery.data,
    usernameApiTag,
    xStarQuery.data?.data,
  ]);

  const titleContentAfter = (
    <EntityTags
      tags={ tags }
      addressHash={ addressQuery.data?.hash }
      registryEntry={ Boolean(registryEntry) }
      isLoading={
        isLoading ||
        (config.features.userOps.isEnabled && userOpsAccountQuery.isPlaceholderData) ||
        (addressProfileAPIFeature.isEnabled && userPropfileApiQuery.isPending) ||
        (xScoreFeature.isEnabled && xStarQuery.isPlaceholderData)
      }
    />
  );

  // API always returns hash in check-summed format except for addresses that are not in the database
  // In this case it returns 404 with empty payload, so we calculate check-summed hash on the client
  const checkSummedHash = React.useMemo(() => {
    if (isLoading) {
      return getCheckedSummedAddress(hash);
    }

    return addressQuery.data?.hash ?? getCheckedSummedAddress(hash);
  }, [ hash, addressQuery.data?.hash, isLoading ]);

  const actions = (
    <Flex data-address-actions align="center" gap={ 2 }>
      { !isLoading && !addressQuery.data?.is_contract && config.features.account.isEnabled && (
        <AddressFavoriteButton hash={ hash } watchListId={ addressQuery.data?.watchlist_address_id }/>
      ) }
      { apiDocsFeature.isEnabled && (
        <Link
          href={ route({ pathname: '/api-docs' }) }
          data-address-api-link
          borderWidth="1px"
          borderColor="hairline"
          borderRadius="control"
          h={{ base: '44px', lg: '32px' }}
          px={ 2 }
          display="inline-flex"
          alignItems="center"
          columnGap={ 1 }
          textStyle="sm"
          fontWeight="medium"
        >
          <IconSvg name="API" boxSize={ 5 }/>
          API
        </Link>
      ) }
      <PopoverRoot positioning={{ placement: 'bottom-end' }}>
        <PopoverTrigger>
          <Button variant="scan_control" size="sm" h={{ base: '44px', lg: '32px' }}>
            <IconSvg name="dots" boxSize={ 4 }/> More
          </Button>
        </PopoverTrigger>
        <PopoverContent w="fit-content">
          <PopoverBody display="flex" gap={ 3 } flexDirection="column" alignItems="flex-start">
            <AddressAdvancedFilterLink address={ hash } typeFilter={ [] } directionFilter={ undefined } isLoading={ isLoading }/>
            { !isLoading && addressQuery.data?.is_contract && addressQuery.data.token &&
              <AddressAddToWallet token={ addressQuery.data.token } variant="button"/> }
            <AddressMultichainInfoButton loading={ isLoading } addressData={ addressQuery.data }/>
            { !isLoading && addressQuery.data?.is_contract && addressQuery.data?.is_verified && config.UI.views.address.solidityscanEnabled &&
              <SolidityscanReport hash={ hash }/> }
            { !isLoading && nameServicesFeature.isEnabled && nameServicesFeature.clusters.isEnabled &&
              <AddressClusters query={ addressClustersQuery } addressHash={ hash }/> }
            <NetworkExplorers type="address" pathParam={ hash }/>
            <AccountActionsMenu isLoading={ isLoading }/>
          </PopoverBody>
        </PopoverContent>
      </PopoverRoot>
    </Flex>
  );
  const titleKind = (() => {
    if (registryEntry) {
      return <Box as="span" fontSize={{ base: '20px', lg: '24px' }} lineHeight="28px">{ registryEntry.name }</Box>;
    }
    return addressType === 'contract' ? 'Contract' : 'Address';
  })();

  return (
    <>
      <Box data-title-row css={{
        '& [data-entity-content]': { whiteSpace: 'normal', overflowWrap: 'anywhere', fontSize: 'inherit' },
      }}>
        <TitleRow
          kind={ titleKind }
          iconWidth={ registryEntry ? 'auto' : undefined }
          icon={ registryEntry ? (
            <Box bg="#0E1A17" borderRadius="10px" px="14px" py="8px" h="56px" display="flex" alignItems="center">
              <Image
                src={ registryEntry.logo.full ?? registryEntry.logo.mark }
                alt={ `${ registryEntry.entity } logo` }
                h="40px"
                w={ registryEntry.logo.full ? 'auto' : '40px' }
                objectFit="contain"
                maxW="none"
              />
            </Box>
          ) : <AddressIdenticon size={ 28 } hash={ checkSummedHash }/> }
          subject={ (
            <AddressEntity
              address={{ hash: checkSummedHash, filecoin: addressQuery.data?.filecoin }}
              truncation="none"
              isLoading={ isLoading }
              noLink
              noIcon
              noRegistryLabel={ Boolean(registryEntry) }
            />
          ) }
          actions={ (
            <AddressQrCode
              boxSize="28px"
              minW="28px"
              minH="28px"
              hash={ addressQuery.data?.filecoin?.robust ?? checkSummedHash }
              isLoading={ isLoading }
            />
          ) }
        />
      </Box>
      <Box my={ 4 }>
        <ChipsRow actions={ actions }>
          { twin && !isLoading && <Badge colorPalette="green">Verified by code match</Badge> }
          { !hideProxy && addressQuery.data?.is_verified && !isLoading && <Badge colorPalette="green">Verified</Badge> }
          { (activity.unavailable || alias.unavailable || addressEnsDomainsQuery.isError || (reverse.isError && reverse.error.status !== 404)) && (
            <Box role="status">Name service unavailable.</Box>
          ) }
          { addressQuery.data?.name && !isLoading &&
            (!registryEntry || !isRegistryName(registryEntry, addressQuery.data.name)) &&
            <Badge maxW="100%">{ addressQuery.data.name }</Badge> }
          { addressQuery.data?.ens_domain_name && (
            <EnsEntity
              domain={ addressQuery.data?.ens_domain_name }
              protocol={ addressMainDomain?.protocol }
              expired={ activity.active === false }
              variant="subheading"
              maxW="var(--chakra-spacing-75)"
            />
          ) }
          { showAlias && (
            <Box role="status" maxW="100%">
              <EnsEntity domain={ resolved.name } protocol={ resolved.protocol } expired/>
            </Box>
          ) }
          { !isLoading && nameServicesFeature.isEnabled && nameServicesFeature.ens.isEnabled &&
            <AddressEnsDomains query={ addressEnsDomainsQuery } addressHash={ hash } mainDomainName={ addressQuery.data?.ens_domain_name }/> }
          { poolLabel && (
            <Link href={ `https://launchpad.paxeer.app/coin/${ poolLabel.tokenAddress }` } external>
              View on incipio
            </Link>
          ) }
          { titleContentAfter }
        </ChipsRow>
      </Box>
      { !addressMetadataQuery.isPending &&
        <AddressAlerts tags={ addressMetadataQuery.data?.addresses?.[hash.toLowerCase()]?.tags }/> }
      { config.features.metasuites.isEnabled && <Box display="none" id="meta-suites__address" data-ready={ !isLoading }/> }
      <AddressDetails
        addressQuery={ addressQuery }
        domainExpired={ activity.active === false }
        verifiedTwin={ twin }
        hideProxy={ hideProxy }
        countersQuery={ countersQuery }
        isLoading={ isLoading }
        nameTags={ tags.filter(tag => [ 'name', 'private_tag', 'watchlist' ].includes(tag.tagType)) }
      />
      <Box mt={ 8 } css={{
        '& [data-entity-tabs] > [role=tabpanel]': { pt: 3 },
        '& [data-tab-count]': { fontSize: '11px', color: 'inherit', bg: 'blackAlpha.100', borderRadius: 'pill', px: 1 },
        '& [data-tab-label]': { display: 'inline-flex', gap: 1, alignItems: 'center' },
        '& [data-scan-table-card] tr > :first-child': { bg: 'bg.surface' },
        '& [data-scan-table-card] [data-actions] a': {
          display: 'inline-flex', alignItems: 'center', gap: 1, h: '30px', px: 2,
          borderWidth: '1px', borderColor: 'hairline', borderRadius: 'pill', fontSize: '12.5px',
        },
        '& [data-scan-table-card] [data-actions] button': { minH: '30px', h: '30px', fontSize: '12.5px' },
        '& [data-scan-table-card] [data-header] [data-actions]': { ml: 'auto' },
        '& [data-scan-table-card] [data-footer-pagination]': { ml: 'auto' },
        '& [data-scan-table-card] [data-footer-rows] button': { minH: '30px', h: '30px' },
      }}>
        <RoutedTabs tabs={ entityTabs } displayMode="entity" isLoading={ isTabsLoading } variant="pill" size="sm"/>
      </Box>
      <Box mt={ 3 }>
        <Footnote>An address identifies an account or smart contract and lets you follow its balances and activity on the network.</Footnote>
      </Box>
      <TextAd mt={ 6 }/>
    </>
  );
};

export default AddressPageContent;
