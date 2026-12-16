import { Box, Flex, Separator } from '@chakra-ui/react';
import React from 'react';

import config from 'configs/app';
import { frameColumn } from 'ui/shared/layout/utils';
import NavigationDesktop from 'ui/snippets/navigation/horizontal/NavigationDesktop';
import NetworkLogo from 'ui/snippets/networkLogo/NetworkLogo';
import SearchBar from 'ui/snippets/searchBar/SearchBarDesktop';
import TopBar from 'ui/snippets/topBar/TopBar';
import UserProfileDesktop from 'ui/snippets/user/UserProfileDesktop';

type Props = {
  isHome?: boolean;
  renderSearchBar?: () => React.ReactNode;
};

const HeaderDesktop = ({ isHome, renderSearchBar }: Props) => (
  <Box
    as="header"
    data-label="desktop-header"
    display={{ base: 'none', lg: 'block' }}
    position="sticky"
    top={ 0 }
    zIndex="sticky"
    bg="surface"
  >
    <TopBar isHome={ isHome }>
      { !isHome && (renderSearchBar ? renderSearchBar() : <SearchBar compact/>) }
    </TopBar>
    <Box borderBottomWidth="1px" borderColor="hairline">
      <Flex { ...frameColumn } data-label="header-row" h="55px" align="center" gap={ 6 }>
        <Box data-label="header-brand" flexShrink={ 0 }><NetworkLogo/></Box>
        <Box data-label="header-menu" ml="auto"><NavigationDesktop/></Box>
        { config.features.account.isEnabled && <Separator orientation="vertical" h={ 5 } borderColor="hairline"/> }
        <UserProfileDesktop buttonSize="sm" buttonVariant="header"/>
      </Flex>
    </Box>
  </Box>
);

export default React.memo(HeaderDesktop);
