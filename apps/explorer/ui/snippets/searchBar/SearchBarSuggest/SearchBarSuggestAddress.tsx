import { Box, Text, Flex, Grid } from '@chakra-ui/react';
import React from 'react';

import type { ItemsProps } from './types';
import type { SearchResultAddressOrContract, SearchResultMetadataTag } from 'types/api/search';
import type * as multichain from 'types/client/multichainAggregator';

import { toBech32Address } from 'lib/address/bech32';
import { getRegistryEntry } from 'lib/address/registry';
import * as contract from 'lib/multichain/contract';
import { ADDRESS_REGEXP } from 'toolkit/utils/regexp';
import type { AddressName } from 'ui/searchResults/getAddressName';
import getAddressName from 'ui/searchResults/getAddressName';
import SearchResultAddressName from 'ui/searchResults/SearchResultAddressName';
import SearchResultEntityTag from 'ui/searchResults/SearchResultEntityTag';
import ContractCertifiedLabel from 'ui/shared/ContractCertifiedLabel';
import * as AddressEntity from 'ui/shared/entities/address/AddressEntity';
import HashStringShortenDynamic from 'ui/shared/HashStringShortenDynamic';

import { registryResultLayout, resultLayout } from './resultLayout';

type Props = ItemsProps<SearchResultAddressOrContract | SearchResultMetadataTag | multichain.QuickSearchResultAddress>;

const SearchBarSuggestAddress = ({ data, searchTerm, addressFormat }: Props) => {
  const shouldHighlightHash = ADDRESS_REGEXP.test(searchTerm);
  const hash = 'filecoin_robust_address' in data ? data.filecoin_robust_address ||
    (addressFormat === 'bech32' ? toBech32Address(data.address_hash) : data.address_hash) : data.address_hash;

  const isContract = (() => {
    if ('chain_infos' in data) {
      return contract.isContract(data);
    }
    return data.type === 'contract' || data.is_smart_contract_address;
  })();

  const isVerified = (() => {
    if ('chain_infos' in data) {
      return contract.isVerified(data);
    }
    return data.is_smart_contract_verified;
  })();

  const icon = (
    <AddressEntity.Icon
      address={{
        hash: data.address_hash,
        is_contract: isContract,
        name: '',
        is_verified: isVerified,
        ens_domain_name: null,
        implementations: null,
      }}
    />
  );
  const addressName: AddressName | undefined = (() => {
    if ('chain_infos' in data) {
      const text = contract.getName(data);
      return text ? { text } : undefined;
    }
    return getAddressName(data, searchTerm);
  })();
  const registryEntry = !addressName?.domain && getRegistryEntry(data.address_hash, isContract);
  const registryAddress = {
    hash: data.address_hash, is_contract: isContract, name: addressName?.text || null,
    is_verified: isVerified, ens_domain_name: null, implementations: null,
  };

  const nameEl = addressName && (
    <Flex alignItems="center" overflow="hidden">
      <Text
        color="text.secondary"
        overflow="hidden"
        whiteSpace="nowrap"
        textOverflow="ellipsis"
      >
        <SearchResultAddressName name={ addressName } searchTerm={ searchTerm } suggestion/>
      </Text>
      { 'certified' in data && data.certified && <ContractCertifiedLabel boxSize={ 4 } iconSize={ 4 } ml={ 1 } flexShrink={ 0 }/> }
    </Flex>
  );
  const tagEl = data.type === 'metadata_tag' ? (
    <SearchResultEntityTag
      metadata={ data.metadata }
      addressHash={ hash }
      searchTerm={ searchTerm }
      ml={{ base: 0, lg: 'auto' }}
    />
  ) : null;
  const addressEl = registryEntry ? (
    <AddressEntity.RegistryContainer address={ registryAddress } minWidth={ 0 } maxW="100%">
      <AddressEntity.Icon address={ registryAddress } noIcon={ false }/>
      <AddressEntity.Content address={ registryAddress } noTooltip={ false }/>
    </AddressEntity.RegistryContainer>
  ) : <HashStringShortenDynamic fontFamily="mono" fontVariantNumeric="tabular-nums" hash={ hash } noTooltip/>;
  const secondaryEl = registryEntry ? (
    <Flex minWidth={ 0 } color="text.secondary" fontFamily="mono" fontVariantNumeric="tabular-nums" overflow="hidden">
      <HashStringShortenDynamic hash={ hash } noTooltip/>
    </Flex>
  ) : nameEl;

  return (
    <Grid css={ registryEntry ? registryResultLayout : resultLayout } gap={ 2 }>
      <Flex alignItems="center" mr={ registryEntry ? 0 : 2 } minWidth={ 0 }>
        { !registryEntry && icon }
        <Box
          as={ registryEntry || !shouldHighlightHash ? 'span' : 'mark' }
          display="block"
          overflow="hidden"
          whiteSpace="nowrap"
          fontWeight="bold"
          minWidth={ 0 }
        >
          { addressEl }
        </Box>
      </Flex>
      <Flex alignItems="center" justifyContent="space-between" gap={ 2 } minWidth={ 0 }>
        { secondaryEl }
        { tagEl }
      </Flex>
    </Grid>
  );
};

export default React.memo(SearchBarSuggestAddress);
