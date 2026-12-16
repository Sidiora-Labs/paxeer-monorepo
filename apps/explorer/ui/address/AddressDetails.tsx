import { Box, Flex, Grid, Text } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import React from 'react';

import type { EntityTag as Tag } from 'ui/shared/EntityTags/types';

import { route } from 'nextjs/routes';

import config from 'configs/app';
import useApiQuery from 'lib/api/useApiQuery';
import throwOnResourceLoadError from 'lib/errors/throwOnResourceLoadError';
import getNetworkValidationActionText from 'lib/networks/getNetworkValidationActionText';
import getNetworkValidatorTitle from 'lib/networks/getNetworkValidatorTitle';
import getQueryParamString from 'lib/router/getQueryParamString';
import { Link } from 'toolkit/chakra/link';
import AddressCounterItem from 'ui/address/details/AddressCounterItem';
import { listIdentities } from 'ui/paxeerX/account/utils';
import ServiceDegradationWarning from 'ui/shared/alerts/ServiceDegradationWarning';
import isCustomAppError from 'ui/shared/AppError/isCustomAppError';
import CopyToClipboard from 'ui/shared/CopyToClipboard';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import * as DetailedInfo from 'ui/shared/DetailedInfo/DetailedInfo';
import DetailedInfoSponsoredItem from 'ui/shared/DetailedInfo/DetailedInfoSponsoredItem';
import AddressEntity from 'ui/shared/entities/address/AddressEntity';
import BlockEntity from 'ui/shared/entities/block/BlockEntity';
import TokenEntity from 'ui/shared/entities/token/TokenEntity';
import TxEntity from 'ui/shared/entities/tx/TxEntity';
import EntityTag from 'ui/shared/EntityTags/EntityTag';
import { ScanKeyValue, SummaryCard, SummaryItem } from 'ui/shared/scan';
import ContractCreationStatus from 'ui/shared/statusTag/ContractCreationStatus';

import Address3rdPartyWidgets from './Address3rdPartyWidgets';
import useAddress3rdPartyWidgets from './address3rdPartyWidgets/useAddress3rdPartyWidgets';
import AddressAlternativeFormat from './details/AddressAlternativeFormat';
import AddressBalance from './details/AddressBalance';
import AddressCeloAccount from './details/AddressCeloAccount';
import AddressImplementations from './details/AddressImplementations';
import AddressNetWorth from './details/AddressNetWorth';
import AddressSent from './details/AddressSent';
import FilecoinActorTag from './filecoin/FilecoinActorTag';
import TokenSelect from './tokenSelect/TokenSelect';
import type { AddressCountersQuery } from './utils/useAddressCountersQuery';
import type { AddressQuery } from './utils/useAddressQuery';

const paxeerXFeature = config.features.paxeerXLists;

interface CardProps {
  title: string;
  children: React.ReactNode;
}

const DetailsCard = ({ title, children }: CardProps) => (
  <Box
    data-address-card={ title }
    data-section-group={ title === 'More Info' ? 'ADDRESS INFO' : undefined }
    minW={ 0 }
    overflowWrap="anywhere"
    css={{ '& > div': { h: '100%' } }}
  >
    <SummaryCard title={ title }>{ children }</SummaryCard>
  </Box>
);

interface Props {
  addressQuery: AddressQuery;
  countersQuery: AddressCountersQuery;
  nameTags?: Array<Tag>;
  isLoading?: boolean;
}

const AddressDetails = ({ addressQuery, countersQuery, isLoading, nameTags }: Props) => {
  const router = useRouter();

  const addressHash = getQueryParamString(router.query.hash);

  const addressType = addressQuery.data?.is_contract && addressQuery.data?.proxy_type !== 'eip7702' ? 'contract' : 'eoa';
  const address3rdPartyWidgets = useAddress3rdPartyWidgets(addressType, addressQuery.isPlaceholderData);

  const unifiedAccountQuery = useApiQuery('general:paxeer_x_unified_account', {
    pathParams: { hash: addressHash },
    queryOptions: {
      enabled: paxeerXFeature.isEnabled && Boolean(addressHash),
    },
  });

  const error404Data = React.useMemo(() => ({
    hash: addressHash || '',
    is_contract: false,
    implementations: null,
    token: null,
    watchlist_address_id: null,
    watchlist_names: null,
    creation_transaction_hash: null,
    block_number_balance_updated_at: null,
    name: null,
    exchange_rate: null,
    coin_balance: null,
    has_tokens: false,
    has_token_transfers: true,
    has_validated_blocks: false,
    filecoin: undefined,
    celo: undefined,
    creator_filecoin_robust_address: null,
    creator_address_hash: null,
  }), [ addressHash ]);

  // error handling (except 404 codes)
  if (addressQuery.isError) {
    if (isCustomAppError(addressQuery.error)) {
      const is404Error = addressQuery.isError && 'status' in addressQuery.error && addressQuery.error.status === 404;
      if (!is404Error) {
        throwOnResourceLoadError(addressQuery);
      }
    } else {
      return <DataFetchAlert/>;
    }
  }

  const data = addressQuery.isError ? error404Data : addressQuery.data;

  if (!data) {
    return null;
  }

  const creatorAddressHash = data.creator_address_hash;

  const identities = unifiedAccountQuery.data ? listIdentities(unifiedAccountQuery.data.identities) : [];
  const hasUnifiedAccount = paxeerXFeature.isEnabled && identities.length > 0;

  const overviewCard = (
    <SummaryCard title="Overview">
      <Box data-address-balances>
        { data.coin_balance !== null && <AddressBalance data={ data } isLoading={ isLoading } asTile/> }
        { (config.features.multichainButton.isEnabled || (data.exchange_rate && data.has_tokens)) && (
          <SummaryItem label="Net worth">
            <AddressNetWorth addressData={ addressQuery.data } addressHash={ addressHash } isLoading={ isLoading }/>
          </SummaryItem>
        ) }
        { data.has_tokens && addressQuery.data && <SummaryItem label="Token holdings"><TokenSelect/></SummaryItem> }
      </Box>
    </SummaryCard>
  );

  const moreInfoCard = (
    <DetailsCard title="More Info">
      { data.name && <SummaryItem label={ data.is_contract ? 'Contract name' : 'Name tag' }>{ data.name }</SummaryItem> }
      { addressQuery.data?.ens_domain_name && <SummaryItem label="Domain">{ addressQuery.data.ens_domain_name }</SummaryItem> }
      { !isLoading && Boolean(nameTags?.length) && (
        <SummaryItem label="Name tags">
          <Flex wrap="wrap" gap={ 1 }>
            { nameTags?.map(tag => <EntityTag key={ tag.tagType + tag.slug } data={ tag } addressHash={ addressHash } maxW="100%"/>) }
          </Flex>
        </SummaryItem>
      ) }
      { !isLoading && addressType === 'eoa' && addressQuery.data && (
        <>
          <AddressSent hash={ addressHash }/>
          <AddressSent hash={ addressHash } first/>
        </>
      ) }
      { (creatorAddressHash || data.creation_transaction_hash) && (
        <SummaryItem label={ data.is_contract ? 'Creator' : 'Funded by' }>
          <Flex align="center" wrap="wrap" gap={ 1 }>
            { creatorAddressHash && (
              <AddressEntity
                address={{ hash: creatorAddressHash, filecoin: { robust: data.creator_filecoin_robust_address } }}
                truncation="constant"
                noIcon
              />
            ) }
            { data.creation_transaction_hash && <TxEntity hash={ data.creation_transaction_hash } truncation="constant" noIcon/> }
            { addressQuery.data?.creation_status && <ContractCreationStatus status={ addressQuery.data.creation_status }/> }
          </Flex>
        </SummaryItem>
      ) }
      { data.token && <SummaryItem label="Token tracker"><TokenEntity token={ data.token } isLoading={ isLoading } noCopy/></SummaryItem> }
    </DetailsCard>
  );

  const fallbackTitle = data.is_contract ? 'Contract info' : 'Other info';
  const accountCard = (
    <DetailsCard title={ hasUnifiedAccount ? 'Paxeer X account' : fallbackTitle }>
      { identities.map((identity) => (
        <SummaryItem key={ identity.kind } label={ identity.label }>
          <Flex align="center" gap={ 1 }>
            <Text wordBreak="break-all" whiteSpace="normal" data-identity={ identity.kind }>{ identity.value }</Text>
            <CopyToClipboard text={ identity.value }/>
          </Flex>
        </SummaryItem>
      )) }
      { hasUnifiedAccount && (
        <Link href={ route({ pathname: '/paxeer-x/account/[hash]', query: { hash: addressHash } }) } data-unified-account-link>
          View unified account
        </Link>
      ) }
      { !hasUnifiedAccount && addressQuery.data && !isLoading && (
        <SummaryItem label="Account type">
          { addressType === 'contract' ? 'Smart contract' : 'Externally owned account' }
        </SummaryItem>
      ) }
      { !hasUnifiedAccount && data.is_contract && !isLoading && (
        <SummaryItem label="Source code">{ addressQuery.data?.is_verified ? 'Verified' : 'Unverified' }</SummaryItem>
      ) }
      { addressQuery.data?.proxy_type && !isLoading && <SummaryItem label="Proxy type">{ addressQuery.data.proxy_type }</SummaryItem> }
      { data.block_number_balance_updated_at != null && (
        <SummaryItem label="Last balance update">
          <BlockEntity number={ data.block_number_balance_updated_at } isLoading={ isLoading }/>
        </SummaryItem>
      ) }
      <DetailedInfo.Container templateColumns="minmax(0, 1fr)">
        { data.has_validated_blocks && countersQuery.data?.validations_count != null && !countersQuery.isError && (
          <ScanKeyValue
            label={ `Blocks ${ getNetworkValidationActionText() }` }
            hint={ `Number of blocks ${ getNetworkValidationActionText() } by this ${ getNetworkValidatorTitle() }` }
            isLoading={ isLoading || countersQuery.isPlaceholderData }
          >
            { addressQuery.data ? (
              <AddressCounterItem
                prop="validations_count"
                query={ countersQuery }
                address={ data.hash }
                isAddressQueryLoading={ addressQuery.isPlaceholderData }
                isDegradedData={ addressQuery.isDegradedData }
              />
            ) :
              0 }
          </ScanKeyValue>
        ) }
        { data.celo?.account && <AddressCeloAccount data={ data.celo.account } isLoading={ isLoading }/> }
        <AddressAlternativeFormat isLoading={ isLoading } addressHash={ addressHash }/>
        { data.filecoin?.id && (
          <ScanKeyValue label="ID" hint="Short identifier of an address that may change with chain state updates">
            <Text>{ data.filecoin.id }</Text>
            <CopyToClipboard text={ data.filecoin.id }/>
          </ScanKeyValue>
        ) }
        { data.filecoin?.actor_type && (
          <ScanKeyValue label="Actor" hint="Identifies the purpose and behavior of the address on the Filecoin network">
            <FilecoinActorTag actorType={ data.filecoin.actor_type }/>
          </ScanKeyValue>
        ) }
        { (data.filecoin?.actor_type === 'evm' || data.filecoin?.actor_type === 'ethaccount') && data?.filecoin?.robust && (
          <ScanKeyValue
            label="Ethereum Address"
            hint="0x-style address to which the Filecoin address is assigned by the Ethereum Address Manager"
          >
            <AddressEntity address={{ hash: data.hash }} noIcon noLink/>
          </ScanKeyValue>
        ) }
        { !isLoading && data.is_contract && data.implementations && data.implementations.length > 0 && (
          <AddressImplementations
            data={ data.implementations }
            isLoading={ isLoading }
            proxyType={ data.proxy_type }
          />
        ) }
        { (address3rdPartyWidgets.isEnabled && address3rdPartyWidgets.items.length > 0) && (
          <ScanKeyValue
            label="Widgets"
            hint="Metrics provided by third party partners"
            isLoading={ address3rdPartyWidgets.configQuery.isPlaceholderData || addressQuery.isPlaceholderData }
            multiRow
          >
            <Address3rdPartyWidgets addressType={ addressType } isLoading={ addressQuery.isPlaceholderData }/>
          </ScanKeyValue>
        ) }
        <DetailedInfoSponsoredItem isLoading={ isLoading }/>
      </DetailedInfo.Container>
    </DetailsCard>
  );

  return (
    <>
      { addressQuery.isDegradedData && <ServiceDegradationWarning isLoading={ isLoading } mb={ 6 }/> }
      <Grid
        data-address-details
        templateColumns={{ base: 'minmax(0, 1fr)', lg: 'repeat(3, minmax(0, 1fr))' }}
        gap={ 3 }
      >
        { overviewCard }
        { moreInfoCard }
        { accountCard }
      </Grid>
    </>
  );
};

export default React.memo(AddressDetails);
