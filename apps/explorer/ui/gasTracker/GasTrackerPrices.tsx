import { Box, Grid } from '@chakra-ui/react';
import React from 'react';

import type { GasPrices } from 'types/api/stats';

import { Skeleton } from 'toolkit/chakra/skeleton';
import { TableBody, TableCell, TableColumnHeader, TableHeader, TableRoot, TableRow } from 'toolkit/chakra/table';
import { TableCard } from 'ui/shared/scan';

import GasTrackerPriceSnippet, { formatEstimate, GAS_PRICE_TITLES } from './GasTrackerPriceSnippet';

interface Props {
  prices: GasPrices;
  isLoading: boolean;
}

const PRICE_ORDER: Array<keyof GasPrices> = [ 'fast', 'average', 'slow' ];

export const GasTrackerSummaries = ({ prices, isLoading }: { prices?: GasPrices | null; isLoading: boolean }) => (
  <Grid as="ul" role="list" templateColumns={{ base: '1fr', lg: 'repeat(3, minmax(0, 1fr))' }} gap={ 3 }>
    { PRICE_ORDER.map((type) => <GasTrackerPriceSnippet key={ type } type={ type } data={ prices?.[type] } isLoading={ isLoading }/>) }
  </Grid>
);

const GasTrackerPrices = ({ prices, isLoading }: Props) => (
  <TableCard summary="Gas fee estimates">
    <Box overflowX="auto" role="region" aria-label="Gas fee estimates" tabIndex={ 0 }>
      <TableRoot variant="scan" tableLayout="auto"
        css={{ '& th:first-of-type, & td:first-of-type': { position: 'sticky', left: 0, bg: 'surface' } }}
        minW="600px">
        <TableHeader><TableRow>
          <TableColumnHeader>Speed</TableColumnHeader>
          <TableColumnHeader isNumeric>Base fee (Gwei)</TableColumnHeader>
          <TableColumnHeader isNumeric>Priority fee (Gwei)</TableColumnHeader>
          <TableColumnHeader isNumeric>Confirmation time (s)</TableColumnHeader>
        </TableRow></TableHeader>
        <TableBody>
          { PRICE_ORDER.map((type) => {
            const price = prices[type];
            if (!price) {
              return null;
            }
            return (
              <TableRow key={ type }>
                <TableCell><Skeleton loading={ isLoading }>{ GAS_PRICE_TITLES[type] }</Skeleton></TableCell>
                <TableCell isNumeric>
                  <Skeleton loading={ isLoading }>{ formatEstimate(price.base_fee) ?? '—' }</Skeleton>
                </TableCell>
                <TableCell isNumeric>
                  <Skeleton loading={ isLoading }>{ formatEstimate(price.priority_fee) ?? '—' }</Skeleton>
                </TableCell>
                <TableCell isNumeric>
                  <Skeleton loading={ isLoading }>
                    { formatEstimate(price.time, true) ?? '—' }
                  </Skeleton>
                </TableCell>
              </TableRow>
            );
          }) }
        </TableBody>
      </TableRoot>
    </Box>
  </TableCard>
);

export default React.memo(GasTrackerPrices);
