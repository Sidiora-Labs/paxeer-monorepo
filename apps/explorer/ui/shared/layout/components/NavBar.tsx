import React from 'react';

import useIsMobile from 'lib/hooks/useIsMobile';
import HeaderDesktop from 'ui/snippets/header/HeaderDesktop';
import HeaderMobile from 'ui/snippets/header/HeaderMobile';

const NavBar = ({ isHome }: { isHome?: boolean }) => {
  const isMobile = useIsMobile();

  return isMobile ? <HeaderMobile hideSearchButton={ isHome }/> : <HeaderDesktop isHome={ isHome }/>;
};

export default React.memo(NavBar);
