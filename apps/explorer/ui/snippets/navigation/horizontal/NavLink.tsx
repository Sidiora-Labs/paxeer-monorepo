import { chakra, VisuallyHidden } from '@chakra-ui/react';
import React from 'react';

import type { NavItem } from 'types/client/navigation';

import { route } from 'nextjs-routes';

import { getNavItemDescription, isInternalItem } from 'lib/hooks/useNavItems';
import { Link } from 'toolkit/chakra/link';

import LightningLabel from '../LightningLabel';
import { checkRouteHighlight } from '../utils';

interface Props {
  item: NavItem;
  home?: boolean;
  onClick?: () => void;
}

const NavLink = ({ item, home, onClick }: Props) => {
  const isActive = isInternalItem(item) && item.isActive;

  return (
    <chakra.li listStyleType="none">
      <Link
        href={ isInternalItem(item) ? route(item.nextRoute) : item.url }
        external={ !isInternalItem(item) }
        display="flex"
        alignItems="center"
        aria-current={ isActive ? 'page' : undefined }
        onClick={ onClick }
        w="100%"
        color={ isActive ? 'accent' : 'text.primary' }
        _hover={{ color: 'accent', bg: home ? undefined : 'accent.soft' }}
        px={ home ? { base: 2, lg: 0 } : 4 }
        py={ 2 }
        minH={{ base: '44px', lg: 0 }}
        fontSize={ home ? '15px' : '14.5px' }
        lineHeight="20px"
        fontWeight={ home ? 'medium' : 'normal' }
      >
        <span>{ item.text }</span>
        { !home && <VisuallyHidden>{ getNavItemDescription(item) }</VisuallyHidden> }
        { checkRouteHighlight(item) && <LightningLabel iconColor="accent" isCollapsed={ false }/> }
      </Link>
    </chakra.li>
  );
};

export default React.memo(NavLink);
