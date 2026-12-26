import { Grid, Text, Flex } from '@chakra-ui/react';
import React from 'react';

import type { ItemsProps } from './types';
import type { SearchResultDomain } from 'types/api/search';
import type * as multichain from 'types/client/multichainAggregator';

import { toBech32Address } from 'lib/address/bech32';
import getDomainStatus from 'ui/searchResults/getDomainStatus';
import DomainName from 'ui/shared/entities/ens/DomainName';
import * as EnsEntity from 'ui/shared/entities/ens/EnsEntity';
import HashStringShortenDynamic from 'ui/shared/HashStringShortenDynamic';
import IconSvg from 'ui/shared/IconSvg';

import { resultLayout } from './resultLayout';

const SearchBarSuggestDomain = ({ data, searchTerm, addressFormat }: ItemsProps<SearchResultDomain | multichain.QuickSearchResultDomain>) => {
  const icon = <EnsEntity.Icon protocol={ data.ens_info.protocol }/>;
  const hash = (() => {
    if ('filecoin_robust_address' in data && data.filecoin_robust_address) {
      return data.filecoin_robust_address;
    }
    return addressFormat === 'bech32' && data.address_hash ? toBech32Address(data.address_hash) : data.address_hash;
  })();

  const name = (
    <Text
      fontWeight="bold"
      overflow="hidden"
      whiteSpace="normal" overflowWrap="anywhere"
      textOverflow="ellipsis"
    >
      <DomainName name={ data.ens_info.name } highlight={ searchTerm }/>
    </Text>
  );

  const address = hash ? (
    <Text
      overflow="hidden"
      whiteSpace="nowrap"
      color="text.secondary"
    >
      <HashStringShortenDynamic fontFamily="mono" fontVariantNumeric="tabular-nums" hash={ hash } noTooltip/>
    </Text>
  ) : null;

  const isContractVerified = 'is_smart_contract_verified' in data && data.is_smart_contract_verified && (
    <IconSvg
      aria-hidden={ true }
      name="status/success"
      boxSize={ 'var(--chakra-spacing-3\\.5)' }
      color="positive"
      flexShrink={ 0 }
    />
  );

  const namesCount = 'names_count' in data.ens_info ? data.ens_info.names_count : 0;

  const expiresText = getDomainStatus(data.ens_info);
  const ensNamesCount = namesCount > 39 ? '40+' : `+${ namesCount - 1 }`;
  const additionalInfo = (
    <Text color="text.secondary" textAlign="inherit">
      { namesCount > 1 && !('active' in data.ens_info && data.ens_info.active === false) ? ensNamesCount : expiresText }
    </Text>
  );

  return (
    <Grid alignItems="center" css={ resultLayout } gap={ 2 }>
      <Flex alignItems="center">
        { icon }
        { name }
      </Flex>
      <Flex alignItems="center" overflow="hidden" gap={ 1 }>
        { address }
        { isContractVerified }
      </Flex>
      { additionalInfo }
    </Grid>
  );
};

export default React.memo(SearchBarSuggestDomain);
