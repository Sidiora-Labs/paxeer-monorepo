import { Flex, chakra } from '@chakra-ui/react';
import React from 'react';

import config from 'configs/app';
import useApiQuery from 'lib/api/useApiQuery';
import useIsMobile from 'lib/hooks/useIsMobile';
import { HOMEPAGE_STATS } from 'stubs/stats';
import { Link } from 'toolkit/chakra/link';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { gasPriceGwei } from 'ui/shared/gas/formatGasValue';
import GasInfoTooltip from 'ui/shared/gas/GasInfoTooltip';
import GasPrice from 'ui/shared/gas/GasPrice';
import IconSvg from 'ui/shared/IconSvg';
import { statsRefreshDelay } from 'ui/shared/scan/statsSnapshot';

import GetGasButton from './GetGasButton';
import TopBarCoinPrice from './TopBarCoinPrice';

const TopBarStats = ({ showGasInfo = true, noWrap = false }: { showGasInfo?: boolean; noWrap?: boolean }) => {
  const isMobile = useIsMobile();

  const { data, dataUpdatedAt, isPlaceholderData, isError } = useApiQuery('general:stats', {
    queryOptions: {
      placeholderData: HOMEPAGE_STATS,
      refetchOnMount: false,
      refetchInterval: (query) => statsRefreshDelay(query.state.data?.gas_prices_update_in),
    },
  });

  if (isError) {
    return <div/>;
  }

  const nativeSymbol = config.chain.currency.symbol;
  const secondarySymbol = config.chain.secondaryCoin.symbol;
  const hasNativeCoinPrice = Boolean(nativeSymbol) && !config.UI.nativeCoinPrice.isHidden;
  const hasSecondaryCoinPrice = Boolean(secondarySymbol);
  const gasTracker = config.features.gasTracker;
  const average = data?.gas_prices?.average;
  const gwei = gasPriceGwei(average);
  const gasPrice = noWrap && gwei != null && gasTracker.isEnabled && gasTracker.units.includes('gwei') ?
    `${ gwei.toLocaleString(undefined, { maximumFractionDigits: 6 }) } Gwei` :
    <GasPrice data={ average ?? null }/>;
  const hasGasInfo = showGasInfo && data?.gas_prices && data.gas_prices.average !== null && config.features.gasTracker.isEnabled && (noWrap || !isMobile);

  return (
    <Flex
      alignItems="center"
      fontSize="12.5px"
      fontWeight="medium"
      flexWrap={ noWrap ? 'nowrap' : 'wrap' }
      columnGap={ 4 }
      rowGap={ noWrap ? 0 : 1 }
    >
      { hasNativeCoinPrice && nativeSymbol && (
        <TopBarCoinPrice
          noWrap={ noWrap }
          symbol={ nativeSymbol }
          price={ data?.coin_price }
          change={ data?.coin_price_change_percentage }
          isLoading={ isPlaceholderData }
        />
      ) }
      { hasSecondaryCoinPrice && (!noWrap || !isMobile) && secondarySymbol && (
        <TopBarCoinPrice
          noWrap={ noWrap }
          symbol={ secondarySymbol }
          price={ data?.secondary_coin_price }
          change={ data?.secondary_coin_price_change_percentage }
          isLoading={ isPlaceholderData }
        />
      ) }
      { hasGasInfo && (
        <>
          <Skeleton loading={ isPlaceholderData } display="flex" alignItems="center" gap={ 1 } whiteSpace="nowrap">
            <IconSvg name="gas" boxSize={ 4 } aria-hidden/>
            <chakra.span color="text.secondary">Gas: </chakra.span>
            <GasInfoTooltip
              data={ data }
              dataUpdatedAt={ dataUpdatedAt }
              placement={ !data?.coin_price ? 'bottom-start' : undefined }
            >
              <Link color="accent">
                { gasPrice }
              </Link>
            </GasInfoTooltip>
          </Skeleton>
          { !noWrap && !isPlaceholderData && <GetGasButton/> }
        </>
      ) }
    </Flex>
  );
};

export default React.memo(TopBarStats);
