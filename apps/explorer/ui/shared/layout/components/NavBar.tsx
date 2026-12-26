import React from 'react';

import useIsMobile from 'lib/hooks/useIsMobile';
import HeaderDesktop from 'ui/snippets/header/HeaderDesktop';
import HeaderMobile from 'ui/snippets/header/HeaderMobile';

type Props = {
  isHome?: boolean;
  renderSearchBar?: () => React.ReactNode;
};

const NavBar = ({ isHome, renderSearchBar }: Props) => {
  const isMobile = useIsMobile();

  return isMobile ?
    <HeaderMobile hideSearchButton={ isHome } renderSearchBar={ renderSearchBar }/> :
    <HeaderDesktop isHome={ isHome } renderSearchBar={ renderSearchBar }/>;
};

export default React.memo(NavBar);
