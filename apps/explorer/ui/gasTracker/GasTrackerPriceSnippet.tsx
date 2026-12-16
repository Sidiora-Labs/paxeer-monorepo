import { Box, Flex } from '@chakra-ui/react';
import React from 'react';

import type { GasPriceInfo, GasPrices } from 'types/api/stats';

import config from 'configs/app';
import { useMultichainContext } from 'lib/contexts/multichain';
import { Skeleton } from 'toolkit/chakra/skeleton';
import formatGasValue from 'ui/shared/gas/formatGasValue';
import { SummaryCard, SummaryItem } from 'ui/shared/scan';

interface Props {
  type: keyof GasPrices;
  data: GasPriceInfo;
  isLoading: boolean;
}

export const GAS_PRICE_TITLES: Record<keyof GasPrices, string> = {
  fast: 'Fast',
  average: 'Normal',
  slow: 'Slow',
};

export function formatEstimate(value: number | null, time = false) {
  if (value == null || !Number.isFinite(value)) return;
  return (time ? value / 1000 : value).toLocaleString(undefined, { maximumSignificantDigits: 6 });
}

const GasTrackerPriceSnippet = ({ data, type, isLoading }: Props) => {
  const feature = useMultichainContext()?.chain?.app_config.features.gasTracker || config.features.gasTracker;
  const price = data.price != null ? formatGasValue(data, 'gwei') : undefined;
  const fiat = data.fiat_price != null && data.fiat_price.trim() !== '' ? formatGasValue(data, 'usd') : undefined;
  const values = feature.isEnabled && feature.units[0] === 'usd' ? [ fiat, price ] : [ price, fiat ];
  const seconds = formatEstimate(data.time, true);
  const base = formatEstimate(data.base_fee);
  const priority = formatEstimate(data.priority_fee);

  return (
    <Box as="li" listStyleType="none" minW={ 0 } display="grid">
      <SummaryCard title={ GAS_PRICE_TITLES[type] }>
        { (price || fiat) && (
          <SummaryItem label="Gas price">
            <Skeleton loading={ isLoading } display="inline-flex" gap={ 2 } alignItems="baseline">
              { values.filter(Boolean).map((value, index) => (
                <Box as="span" key={ value } color={ index ? 'text.muted' : 'text.primary' }>{ value }</Box>
              )) }
            </Skeleton>
          </SummaryItem>
        ) }
        { seconds && <SummaryItem label="Estimated time"><Skeleton loading={ isLoading }>{ seconds } s</Skeleton></SummaryItem> }
        <Flex columnGap={ 6 } wrap="wrap">
          { base && <SummaryItem label="Base fee"><Skeleton loading={ isLoading }>{ base } Gwei</Skeleton></SummaryItem> }
          { priority && <SummaryItem label="Priority fee"><Skeleton loading={ isLoading }>{ priority } Gwei</Skeleton></SummaryItem> }
        </Flex>
      </SummaryCard>
    </Box>
  );
};

export default React.memo(GasTrackerPriceSnippet);
