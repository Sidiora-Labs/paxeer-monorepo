import { chakra, Flex } from '@chakra-ui/react';
import React from 'react';

import useNavItems, { isGroupItem } from 'lib/hooks/useNavItems';

import NavigationPromoBanner from '../promoBanner/NavigationPromoBanner';
import NavLink from './NavLink';
import NavLinkGroup from './NavLinkGroup';

const NavigationDesktop = () => {
  const { mainNavItems, shellNavItems } = useNavItems();

  return (
    <chakra.nav aria-label="Main navigation" display="flex" alignItems="center" gap={ 2 }>
      <Flex as="ul" gap={ 6 } alignItems="center">
        { !isGroupItem(mainNavItems[0]) && <NavLink item={ mainNavItems[0] } home/> }
        { shellNavItems.map((item) => (
          <NavLinkGroup key={ item.text } item={ item }/>
        )) }
      </Flex>
      <NavigationPromoBanner/>
    </chakra.nav>
  );
};

export default React.memo(NavigationDesktop);
