import { Box, Flex, Grid, chakra } from '@chakra-ui/react';
import React from 'react';

import config from 'configs/app';
import Hero from 'ui/home/Hero';
import { homeCard, homeLabel } from 'ui/home/homeStyles';
import { INVERT_FILTER } from 'ui/snippets/networkLogo/consts';
import { SearchDraft } from 'ui/snippets/searchBar/SearchDraft';

import { frameColumn } from './utils';

function Magnifier() {
  return (
    <svg aria-hidden width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6">
      <circle cx="9" cy="9" r="5.5"/>
      <path d="m13 13 4 4"/>
    </svg>
  );
}

function Chevron() {
  return (
    <svg aria-hidden width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="m4 6 4 4 4-4"/>
    </svg>
  );
}

const titles: Record<string, string> = {
  '/tx/[hash]': 'Transaction details',
  '/address/[hash]': 'Address',
  '/block/[height_or_hash]': 'Block',
  '/token/[hash]': 'Token',
  '/blocks': 'Blocks',
  '/txs': 'Transactions',
  '/tokens': 'Tokens',
  '/accounts': 'Top Accounts',
  '/exchange-wallets': 'Exchange wallets',
  '/search-results': 'Search results',
  '/stats': 'Charts & stats',
  '/api-docs': config.meta.seo.enhancedDataEnabled ? `${ config.chain.name } API documentation` : 'API documentation',
  '/gas-tracker': 'Gas tracker',
  '/404': 'Page not found',
};

const links = [
  [ 'Home', '' ], [ 'Blockchain', '/blocks' ], [ 'Tokens', '/tokens' ],
  [ 'Resources', '/stats' ], [ 'Developers', '/api-docs' ], [ 'More', '/accounts' ],
];

const Bar = ({ width = '100%' }: { width?: string }) => (
  <Box h="16px" w={ width } bg="hairline" borderRadius="4px"/>
);

function Search({ home }: { home: boolean }) {
  const draft = React.useContext(SearchDraft);
  const capture = React.useCallback((input: HTMLInputElement | null) => {
    if (!input || !draft) return;
    // The native form works before hydration. Keep unfinished searches across the handoff.
    return () => {
      if (input.value || document.activeElement === input) draft.current = { value: input.value, focused: document.activeElement === input };
    };
  }, [ draft ]);

  return (
    <chakra.form role="search" action="/explorer/search-results" display="flex" alignItems="center" w="full"
      h={ home ? { base: '50px', lg: '52px' } : '38px' } borderRadius="8px" borderWidth="1px"
      borderColor={ home ? 'transparent' : 'hairline' } bg={ home ? 'theme.onAccent._light' : 'surface' }
      color={ home ? 'theme.text.primary._light' : 'text.primary' }>
      { home ? (
        <Flex display={{ base: 'none', lg: 'flex' }} w="150px" px={ 4 } justify="space-between" fontSize="14px">
          All Filters <Chevron/>
        </Flex>
      ) : <Box ml={ 3 }><Magnifier/></Box> }
      <chakra.input ref={ capture } name="q" type="search" aria-label="Search" flex={ 1 } minW={ 0 } h="full" px={ 3 }
        fontSize={{ base: '16px', lg: '14px' }} bg="transparent" enterKeyHint="search"
        placeholder={ home ? 'Search by Address / Txn Hash / Block / Token' : 'Search or ask…' }
        _placeholder={{ color: home ? 'theme.text.secondary._light' : 'text.muted' }}/>
      { home && (
        <chakra.button type="submit" aria-label="Submit search" boxSize="36px" mr="7px" display="grid"
          placeItems="center" bg="accent" color="onAccent" borderRadius="8px">
          <Magnifier/>
        </chakra.button>
      ) }
    </chakra.form>
  );
}

function Header({ home }: { home: boolean }) {
  const logo = config.UI.navigation.logo;
  return (
    <Box as="header" bg="surface">
      <Box display={{ base: 'none', lg: 'block' }} borderBottomWidth="1px" borderColor="hairline">
        <Flex { ...frameColumn } align="center" gap={ 4 } h={ home ? '45px' : '53px' }>
          <Bar width="320px"/>
          <Box ml="auto" w="540px">{ !home && <Search home={ false }/> }</Box>
          <Bar width="80px"/>
        </Flex>
      </Box>
      <Box borderBottomWidth="1px" borderColor="hairline">
        <Flex { ...frameColumn } align="center" justify="space-between" h={{ base: '59px', lg: '55px' }}>
          <chakra.a href="/explorer" aria-label="Home" display="flex">
            <chakra.img src={ logo.default } alt={ config.chain.name } w="144px" h="28px"
              _dark={{ display: logo.dark ? 'none' : undefined, filter: logo.dark ? undefined : INVERT_FILTER }}/>
            { logo.dark && <chakra.img src={ logo.dark } alt={ config.chain.name } w="144px" h="28px" display="none" _dark={{ display: 'block' }}/> }
          </chakra.a>
          <Flex as="nav" display={{ base: 'none', lg: 'flex' }} gap={ 6 } fontSize="15px" fontWeight="medium">
            { links.map(([ label, path ]) => (
              <chakra.a key={ label } href={ '/explorer' + path } display="flex" alignItems="center" gap={ 1 }
                color={ home && !path ? 'accent' : undefined }>
                { label }{ path && <Chevron/> }
              </chakra.a>
            )) }
          </Flex>
          <chakra.details display={{ lg: 'none' }} position="relative" zIndex="dropdown">
            <chakra.summary listStyle="none" aria-label="Menu" p={ 2 }>
              <svg aria-hidden width="24" height="24" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M4 7h13M4 12h10M4 17h16"/>
              </svg>
            </chakra.summary>
            <Box as="nav" position="absolute" right={ 0 } bg="surface" p={ 4 }>
              { links.map(([ label, path ]) => <chakra.a key={ label } display="block" py={ 2 } href={ '/explorer' + path }>{ label }</chakra.a>) }
            </Box>
          </chakra.details>
        </Flex>
      </Box>
      { !home && <Box display={{ lg: 'none' }} pt={ 3 } bg="canvas"><Box { ...frameColumn }><Search home={ false }/></Box></Box> }
    </Box>
  );
}

function Summary() {
  return (
    <Grid { ...homeCard } minH={{ base: '462px', lg: '166px' }} mt="-48px" position="relative" p={ 4 } templateColumns={{ lg: 'repeat(3, minmax(0, 1fr))' }}>
      { [ [ config.chain.currency.symbol + ' price', config.chain.currency.symbol + ' market cap' ], [ 'Transactions', 'Latest block' ] ].map((labels, i) => (
        <Box key={ i } pr={{ lg: 4 }} pl={{ lg: i * 4 }}>
          { labels.map(label => (
            <Flex key={ label } h="66px" align="center" gap={ 3 } color="text.secondary"
              _last={{ borderTopWidth: '1px', borderColor: 'border.divider' }}>
              <Box boxSize="28px" borderRadius="full" bg="hairline"/>
              <Box><Box { ...homeLabel } mb="5px">{ label }</Box><Bar width="120px"/></Box>
            </Flex>
          )) }
        </Box>
      )) }
      <Box pt={{ base: 4, lg: 0 }} pl={{ lg: 4 }}>
        <Box { ...homeLabel }>{ config.chain.name } transaction history in 14 days</Box>
        <Box bg="hairline" mt={ 2 } h="106px" borderRadius="4px"/>
      </Box>
    </Grid>
  );
}

function Rows({ title }: { title?: string }) {
  return (
    <Box { ...homeCard } px={ 4 }>
      { title && <Flex align="center" h="62px" fontSize="15.5px" fontWeight="semibold">{ title }</Flex> }
      { Array.from({ length: 6 }, (_, i) => (
        <Flex key={ i } align="center" h="72px" gap={ 4 } borderTopWidth="1px" borderColor="hairline">
          <Bar width="20%"/><Bar width="38%"/><Bar width="15%"/>
        </Flex>
      )) }
    </Box>
  );
}

export default function InitialFrame({ pathname, chartTitle }: { pathname: string; chartTitle?: string }) {
  // Error documents are static and may be built without runtime chain settings.
  if (pathname === '/404' || pathname === '/_error') {
    return <Box as="main" p={ 6 }>{ titles[pathname] ?? 'Something went wrong' }</Box>;
  }
  const home = pathname === '/';
  const title = chartTitle || titles[pathname] || config.chain.name;
  return (
    <Box data-initial-frame bg="canvas" minH="100dvh" containerType="inline-size">
      <Header home={ home }/>
      <Box as="main" { ...frameColumn } aria-busy="true">
        { home ? (
          <>
            <Hero><Search home/></Hero>
            <Summary/>
            <Box mt={ 2 } h={{ base: '52px', lg: '22px' }}><Bar width="320px"/></Box>
            <Grid mt={ 6 } gap={ 4 } templateColumns={{ lg: 'repeat(2, minmax(0, 1fr))' }}>
              <Rows title="Latest Blocks"/><Rows title="Latest Transactions"/>
            </Grid>
          </>
        ) : (
          <>
            <Box as="h1" pt="48px" pb="20px" fontSize="19px" lineHeight="28px" fontWeight="bold">{ title }</Box>
            <Rows/>
          </>
        ) }
      </Box>
    </Box>
  );
}
