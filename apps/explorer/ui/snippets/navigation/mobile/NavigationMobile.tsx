import { Box, Flex, VStack } from '@chakra-ui/react';
import React from 'react';

import { isInjected } from 'configs/app/features/blockchainInteraction';
import useNavItems, { isGroupItem } from 'lib/hooks/useNavItems';
import useIsAuth from 'ui/snippets/auth/useIsAuth';
import TopBar from 'ui/snippets/topBar/TopBar';
import InjectedWalletButton from 'ui/snippets/user/wallet/InjectedWalletButton';

import NavLink from '../horizontal/NavLink';
import NavigationPromoBanner from '../promoBanner/NavigationPromoBanner';
import NavLinkRewards from '../vertical/NavLinkRewards';
import NavLinkGroup from './NavLinkGroup';

interface Props {
  onNavLinkClick?: () => void;
  isMarketplaceAppPage?: boolean;
}

const NavigationMobile = ({ onNavLinkClick, isMarketplaceAppPage }: Props) => {
  const { mainNavItems, shellNavItems, accountNavItems } = useNavItems();
  const groupName = React.useId();
  const isAuth = useIsAuth();

  return (
    <Flex flexDirection="column" flexGrow={ 1 } gap={ 4 }>
      <Box as="nav" aria-label="Mobile navigation">
        <VStack as="ul" gap={ 0 } alignItems="stretch">
          { !isGroupItem(mainNavItems[0]) && <NavLink item={ mainNavItems[0] } home onClick={ onNavLinkClick }/> }
          { shellNavItems.map((item) => (
            <NavLinkGroup
              key={ item.text }
              item={ item }
              groupName={ groupName }
              onNavLinkClick={ onNavLinkClick }
            />
          )) }
        </VStack>
      </Box>
      { isInjected && <InjectedWalletButton onSelect={ onNavLinkClick } variant="outline"/> }
      { isAuth && (
        <Box
          as="nav"
          aria-label="Account navigation"
          pt={ 3 }
          borderTopWidth="var(--chakra-border-widths-1)"
          borderColor="hairline"
        >
          <VStack as="ul" gap={ 0 } alignItems="stretch">
            <NavLinkRewards onClick={ onNavLinkClick } isCollapsed={ false }/>
            { accountNavItems.map((item) => <NavLink key={ item.text } item={ item } onClick={ onNavLinkClick }/>) }
          </VStack>
        </Box>
      ) }
      <NavigationPromoBanner isCollapsed={ isMarketplaceAppPage ? false : undefined }/>
      <TopBar inMenu/>
    </Flex>
  );
};

export default NavigationMobile;
