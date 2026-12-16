import { Box, Flex } from '@chakra-ui/react';
import React from 'react';

import type { GasPriceInfo, GasPrices } from 'types/api/stats';

import config from 'configs/app';
import { useMultichainContext } from 'lib/contexts/multichain';
import formatGasValue from 'ui/shared/gas/formatGasValue';
import { SummaryCard, SummaryItem } from 'ui/shared/scan';

interface Props {
  type: keyof GasPrices;
  data?: GasPriceInfo | null;
  isLoading: boolean;
}

export const GAS_PRICE_TITLES: Record<keyof GasPrices, string> = {
  fast: 'Fast',
  average: 'Normal',
  slow: 'Slow',
};

export function formatEstimate(value: number | null | undefined, time = false) {
  if (value == null || !Number.isFinite(value)) return;
  return (time ? value / 1000 : value).toLocaleString(undefined, { maximumSignificantDigits: 6 });
}

const GasTrackerPriceSnippet = ({ data, type, isLoading }: Props) => {
  const feature = useMultichainContext()?.chain?.app_config.features.gasTracker || config.features.gasTracker;
  const estimate = isLoading ? undefined : data;
  const price = estimate?.price != null ? formatGasValue(estimate, 'gwei') : undefined;
  const fiat = estimate?.fiat_price?.trim() ? formatGasValue(estimate, 'usd') : undefined;
  const values = feature.isEnabled && feature.units[0] === 'usd' ? [ fiat, price ] : [ price, fiat ];
  const seconds = formatEstimate(estimate?.time, true);
  const base = formatEstimate(estimate?.base_fee);
  const priority = formatEstimate(estimate?.priority_fee);

  return (
    <Box as="li" listStyleType="none" minW={ 0 } display="grid">
      <SummaryCard title={ GAS_PRICE_TITLES[type] }>
        { (price || fiat) ? (
          <SummaryItem label="Gas price">
            <Flex display="inline-flex" gap={ 2 } alignItems="baseline">
              { values.filter(Boolean).map((value, index) => (
                <Box as="span" key={ value } color={ index ? 'text.muted' : 'text.primary' }>{ value }</Box>
              )) }
            </Flex>
          </SummaryItem>
        ) : <SummaryItem label="Gas price">—</SummaryItem> }
        { seconds && <SummaryItem label="Estimated time">{ seconds } s</SummaryItem> }
        <Flex columnGap={ 6 } wrap="wrap">
          { base && <SummaryItem label="Base fee">{ base } Gwei</SummaryItem> }
          { priority && <SummaryItem label="Priority fee">{ priority } Gwei</SummaryItem> }
        </Flex>
      </SummaryCard>
    </Box>
  );
};

export default React.memo(GasTrackerPriceSnippet);
