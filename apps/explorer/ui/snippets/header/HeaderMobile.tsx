import { Box, Flex } from '@chakra-ui/react';
import React from 'react';

import { frameColumn } from 'ui/shared/layout/utils';
import NetworkLogo from 'ui/snippets/networkLogo/NetworkLogo';
import SearchBar from 'ui/snippets/searchBar/SearchBarDesktop';
import UserProfileDesktop from 'ui/snippets/user/UserProfileDesktop';

import Burger from './Burger';

type Props = {
  renderSearchBar?: () => React.ReactNode;
  hideSearchButton?: boolean;
  onGoToSearchResults?: (searchTerm: string) => void;
};

const HeaderMobile = ({ hideSearchButton, onGoToSearchResults, renderSearchBar }: Props) => (
  <Box
    as="header"
    data-label="mobile-header"
    display={{ base: 'block', lg: 'none' }}
    position="sticky"
    top={ 0 }
    zIndex="sticky2"
    bg="surface"
  >
    <Box borderBottomWidth="1px" borderColor="hairline">
      <Flex { ...frameColumn } data-label="header-row" h="59px" justify="space-between" align="center">
        <NetworkLogo/>
        <Flex align="center" gap={ 3 }>
          <UserProfileDesktop buttonSize="sm" buttonVariant="header"/>
          <Burger/>
        </Flex>
      </Flex>
    </Box>
    { !hideSearchButton && (
      <Box bg="canvas" pt={ 3 }>
        <Box { ...frameColumn }>{ renderSearchBar ? renderSearchBar() : <SearchBar onGoToSearchResults={ onGoToSearchResults }/> }</Box>
      </Box>
    ) }
  </Box>
);

export default React.memo(HeaderMobile);
