import { Box, HStack } from '@chakra-ui/react';
import React from 'react';

import { useMarketplaceContext } from 'lib/contexts/marketplace';
import shortenString from 'lib/shortenString';
import useAccountWithDomain from 'lib/web3/useAccountWithDomain';
import { Button, type ButtonProps } from 'toolkit/chakra/button';
import DomainName from 'ui/shared/entities/ens/DomainName';
import IconSvg from 'ui/shared/IconSvg';

import UserIdenticon from '../../UserIdenticon';
import { getUserHandle } from '../common/utils';

interface Props extends ButtonProps {
  email?: string;
}

const UserProfileButton = ({ selected, email, ...rest }: Props) => {
  const { isAutoConnectDisabled } = useMarketplaceContext();
  const accountWithDomain = useAccountWithDomain(true);

  const isLoading = accountWithDomain.isLoading;

  const content = (() => {
    if (selected && !isLoading) {
      return accountWithDomain.address ? (
        <HStack gap={ 2 }>
          <UserIdenticon address={ accountWithDomain.address } isAutoConnectDisabled={ isAutoConnectDisabled }/>
          <Box
            display={{ base: 'none', md: 'block' }}
            maxW="calc(var(--chakra-spacing-40) + var(--chakra-spacing-10))"
            overflow="hidden"
            textOverflow="ellipsis"
            whiteSpace="nowrap"
          >
            { accountWithDomain.domain ? <DomainName name={ accountWithDomain.domain }/> : shortenString(accountWithDomain.address) }
          </Box>
        </HStack>
      ) : (
        <HStack gap={ 2 }>
          <IconSvg aria-hidden={ true } name="profile" boxSize={ 5 }/>
          <Box display={{ base: 'none', md: 'block' }}>{ email ? getUserHandle(email) : 'My profile' }</Box>
        </HStack>
      );
    }

    return <HStack gap={ 2 }><IconSvg aria-hidden={ true } name="profile" boxSize={ 5 }/>Sign In</HStack>;
  })();

  return (
    <Button
      px={{ base: 2.5, lg: 3 }}
      selected={ selected }
      highlighted={ isAutoConnectDisabled }
      fontWeight={ selected ? 'bold' : undefined }
      loading={ isLoading }
      { ...rest }
    >
      { content }
    </Button>
  );
};

export default React.memo(UserProfileButton);
