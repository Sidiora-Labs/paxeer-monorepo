import { Box, Flex, Grid } from '@chakra-ui/react';
import React from 'react';

import config from 'configs/app';
import { previewHomeRows } from 'lib/api/takeHomeRequest';
import consecutiveBlocks from 'ui/home/consecutiveBlocks';
import { homeCard, homeLabel } from 'ui/home/homeStyles';

export const Bar = ({ width = '100%' }: { width?: string }) => (
  <Box h="16px" w={ width } bg="hairline" borderRadius="4px"/>
);

export function Summary() {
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

type Title = 'Latest Blocks' | 'Latest Transactions';

function useRows(title?: Title) {
  const source = React.useMemo(() => {
    if (!title) return;
    return previewHomeRows(title === 'Latest Transactions' ? 'general:homepage_txs' : 'general:homepage_blocks');
  }, [ title ]);
  const subscribe = React.useCallback((notify: () => void) => {
    let active = true;
    void source?.ready.then(() => {
      if (active) notify();
    });
    return () => {
      active = false;
    };
  }, [ source ]);
  return React.useSyncExternalStore(subscribe, () => source?.read(), () => undefined);
}

const shorten = (hash: string) => hash.slice(0, 8) + '…' + hash.slice(-6);

export function Rows({ title }: { title?: Title }) {
  const transaction = title === 'Latest Transactions';
  const height = transaction ? '140px' : '111px';
  const wideHeight = transaction ? '83px' : '81px';
  const rows = useRows(title);
  const visible = rows && rows.every(row => 'height' in row) ? consecutiveBlocks(rows) : rows;
  return (
    <Box { ...homeCard } css={{ containerType: 'inline-size' }}>
      { title && <Flex align="center" px={ 4 } h="62px" fontSize="15.5px" fontWeight="semibold">{ title }</Flex> }
      { Array.from({ length: 6 }, (_, i) => {
        const row = visible?.[i];
        const block = row && 'height' in row ? row : undefined;
        const tx = row && 'from' in row ? row : undefined;
        const path = tx?.transaction_types.includes('price_update') ? 'feed/update' : 'tx';
        return (
          <Flex key={ i } px={ 4 } align="center" gap={ 4 } borderTopWidth="1px" borderColor="hairline"
            data-latest-block={ block?.height } data-latest-tx={ tx?.hash }
            css={ title ? { height, '@container (min-width: 560px)': { height: wideHeight } } : { height: '72px' } }>
            { block && (
              <>
                <Box asChild color="accent" fontWeight="medium"><a href={ `${ config.app.basePath }/block/${ block.height }` }>{ block.height }</a></Box>
                <Box color="text.muted" fontSize="sm">{ shorten(block.hash) }</Box>
                { typeof block.transactions_count === 'number' && <Box ml="auto" fontSize="sm">{ block.transactions_count } txns</Box> }
              </>
            ) }
            { tx && (
              <>
                <Box asChild color="accent" fontWeight="medium">
                  <a href={ `${ config.app.basePath }/${ path }/${ encodeURIComponent(tx.hash) }` } title={ tx.hash }>{ shorten(tx.hash) }</a>
                </Box>
                <Box color="text.muted" fontSize="sm">From { shorten(tx.from.hash) }</Box>
              </>
            ) }
            { !row && (
              <><Bar width="20%"/><Bar width="38%"/><Bar width="15%"/></>
            ) }
          </Flex>
        );
      }) }
      { title && <Box h="50px" borderTopWidth="1px" borderColor="hairline"/> }
    </Box>
  );
}

export function InitialStats() {
  return (
    <Box as="section" aria-label="Network statistics" data-label="home-stats">
      <Summary/>
      <Box mt={ 2 } h={{ base: '52px', lg: '22px' }}><Bar width="320px"/></Box>
    </Box>
  );
}

export function InitialHomeSkeleton() {
  return (
    <>
      <InitialStats/>
      <Grid mt={ 6 } gap={ 4 } templateColumns={{ lg: 'repeat(2, minmax(0, 1fr))' }}>
        <Rows title="Latest Blocks"/><Rows title="Latest Transactions"/>
      </Grid>
    </>
  );
}
