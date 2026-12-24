import { Box, Flex, Grid } from '@chakra-ui/react';
import React from 'react';

import config from 'configs/app';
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

export function Rows({ title }: { title?: string }) {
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

export function InitialHomeSkeleton() {
  return (
    <>
      <Summary/>
      <Box mt={ 2 } h={{ base: '52px', lg: '22px' }}><Bar width="320px"/></Box>
      <Grid mt={ 6 } gap={ 4 } templateColumns={{ lg: 'repeat(2, minmax(0, 1fr))' }}>
        <Rows title="Latest Blocks"/><Rows title="Latest Transactions"/>
      </Grid>
    </>
  );
}
