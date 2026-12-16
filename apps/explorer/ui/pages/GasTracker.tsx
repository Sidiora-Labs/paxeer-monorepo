import {
  Box,
  Flex,
  chakra,
} from '@chakra-ui/react';
import React from 'react';

import config from 'configs/app';
import useApiQuery from 'lib/api/useApiQuery';
import { HOMEPAGE_STATS } from 'stubs/stats';
import { Alert } from 'toolkit/chakra/alert';
import { Skeleton } from 'toolkit/chakra/skeleton';
import GasTrackerChart from 'ui/gasTracker/GasTrackerChart';
import GasTrackerFaq from 'ui/gasTracker/GasTrackerFaq';
import GasTrackerNetworkUtilization from 'ui/gasTracker/GasTrackerNetworkUtilization';
import GasTrackerPrices, { GasTrackerSummaries } from 'ui/gasTracker/GasTrackerPrices';
import TextAd from 'ui/shared/ad/TextAd';
import GasInfoUpdateTimer from 'ui/shared/gas/GasInfoUpdateTimer';
import IconSvg from 'ui/shared/IconSvg';
import NativeTokenIcon from 'ui/shared/NativeTokenIcon';
import { Footnote, TitleRow } from 'ui/shared/scan';
import Time from 'ui/shared/time/Time';
import useStatsService from 'ui/stats/useStatsService';

const GasTracker = () => {
  const hasStatsService = useStatsService();
  const { data, isPlaceholderData, isError, error, dataUpdatedAt } = useApiQuery('general:stats', {
    queryOptions: {
      placeholderData: HOMEPAGE_STATS,
      refetchOnMount: false,
    },
  });

  if (isError) {
    throw new Error(undefined, { cause: error });
  }

  const isLoading = isPlaceholderData;

  const networkInfo = (
    <Flex
      alignItems={{ base: 'flex-start', lg: 'center' }}
      fontSize="12.5px"
      w="100%"
      columnGap={ 3 }
      rowGap={ 1 }
      flexDir={{ base: 'column', lg: 'row' }}
    >
      { typeof data?.network_utilization_percentage === 'number' &&
        <GasTrackerNetworkUtilization percentage={ data.network_utilization_percentage } isLoading={ isLoading }/> }
      { data?.gas_price_updated_at && (
        <Skeleton loading={ isLoading } whiteSpace="normal" display="flex" flexWrap="wrap" minW={ 0 } maxW="100%" alignItems="center">
          <chakra.span whiteSpace="pre-wrap">Last updated </chakra.span>
          <Time timestamp={ data.gas_price_updated_at } format="DD MMM, HH:mm:ss" color="text.secondary"/>
          { data.gas_prices_update_in > 0 && (
            <GasInfoUpdateTimer
              key={ dataUpdatedAt }
              startTime={ dataUpdatedAt }
              duration={ data.gas_prices_update_in }
              ml={ 2 }
            />
          ) }
        </Skeleton>
      ) }
      { data?.coin_price && (
        <Skeleton loading={ isLoading } ml={{ base: 0, lg: 'auto' }} whiteSpace="pre" display="flex" alignItems="center">
          <NativeTokenIcon mr={ 2 } boxSize={ 4 }/>
          <chakra.span color="text.secondary">{ config.chain.currency.symbol }</chakra.span>
          <span> ${ Number(data.coin_price).toLocaleString(undefined, { maximumSignificantDigits: 6 }) }</span>
        </Skeleton>
      ) }
    </Flex>
  );

  const prices = data?.gas_prices;
  const hasPrices = prices && Object.values(prices).some(Boolean);

  return (
    <>
      <TitleRow kind="Gas tracker" icon={ <IconSvg name="gas" boxSize={ 6 }/> } actions={ <TextAd/> }/>
      <Box mt={ 5 }>
        { hasPrices ? <GasTrackerSummaries prices={ prices } isLoading={ isLoading }/> :
          !isLoading && <Alert status="warning">No recent data available</Alert> }
      </Box>
      { (data?.network_utilization_percentage != null || data?.gas_price_updated_at || data?.coin_price) && (
        <Box mt={ 3 }><Footnote>{ networkInfo }</Footnote></Box>
      ) }
      { config.features.stats.isEnabled && hasStatsService && (
        <Box mt={ 5 } _empty={{ display: 'none' }}>
          <GasTrackerChart/>
        </Box>
      ) }
      { hasPrices && <Box mt={ 5 }><GasTrackerPrices prices={ prices } isLoading={ isLoading }/></Box> }
      { config.meta.seo.enhancedDataEnabled && <GasTrackerFaq/> }
    </>
  );
};

export default GasTracker;
