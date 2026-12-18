import React from 'react';

import SearchBar from 'ui/snippets/searchBar/SearchBarDesktop';

import Hero from './Hero';

export { BACKGROUND_DEFAULT } from './Hero';

const HeroBanner = () => <Hero><SearchBar isHeroBanner/></Hero>;

export default React.memo(HeroBanner);
