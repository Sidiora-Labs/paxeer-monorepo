import { Box, Card, chakra, Flex, Grid } from '@chakra-ui/react';
import React, { useCallback, useState } from 'react';

import type * as stats from '@blockscout/stats-types';
import type { StatsIntervalIds } from 'types/client/stats';

import config from 'configs/app';
import useApiQuery from 'lib/api/useApiQuery';
import { useMultichainContext } from 'lib/contexts/multichain';
import { Skeleton } from 'toolkit/chakra/skeleton';
import GasInfoTooltip from 'ui/shared/gas/GasInfoTooltip';
import IconSvg from 'ui/shared/IconSvg';
import { EmptyState } from 'ui/shared/scan';

import ChartsLoadingErrorAlert from './ChartsLoadingErrorAlert';
import ChartWidgetContainer from './ChartWidgetContainer';
import { getStatsSectionAnchorId } from './constants';
import { findExplorerChart } from './explorerCharts';
import ExplorerChartWidget from './ExplorerChartWidget';
import useStatsService, { isPaxscanStats } from './useStatsService';

type Props = {
  onLineError?: (id: string) => void;
  initialFilterQuery: string;
  isError: boolean;
  isPlaceholderData: boolean;
  charts?: Array<stats.LineChartSection>;
  interval: StatsIntervalIds;
  sections?: Array<stats.LineChartSection>;
  selectedSectionId: string;
};

const ChartsWidgetsList = ({
  onLineError, isError, isPlaceholderData, charts, interval, initialFilterQuery, sections, selectedSectionId,
}: Props) => {
  const hasStatsService = useStatsService();
  const [ isSomeChartLoadingError, setIsSomeChartLoadingError ] = useState(false);
  const hasCharts = sections?.some((section) => section.charts.length > 0);
  const hasDisplayedCharts = charts?.some((section) => section.charts.length > 0);
  const sectionRef = React.useRef<HTMLElement | null>(null);

  const shouldScrollToSection = Boolean(initialFilterQuery);

  React.useEffect(() => {
    if (shouldScrollToSection) {
      sectionRef.current?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    }
  }, [ shouldScrollToSection ]);

  const { chain } = useMultichainContext() || {};
  const isGasTrackerEnabled = config.features.gasTracker.isEnabled;

  const homeStatsQuery = useApiQuery('general:stats', {
    queryOptions: {
      refetchOnMount: false,
      enabled: isGasTrackerEnabled,
    },
  });

  const handleChartLoadingError = useCallback(
    () => setIsSomeChartLoadingError(true),
    [ setIsSomeChartLoadingError ]);

  if (isError) {
    return <ChartsLoadingErrorAlert/>;
  }

  if (!hasDisplayedCharts) {
    const selectedSection = sections?.find((section) => section.id === selectedSectionId);
    return (
      <Card.Root>
        <EmptyState description={ hasCharts ? 'Try a different chart name or section.' :
          `No charts are available${ selectedSection ? ` in ${ selectedSection.title }` : '' }.` }/>
      </Card.Root>
    );
  }

  return (
    <Box>
      { isSomeChartLoadingError && (
        <ChartsLoadingErrorAlert/>
      ) }

      <section ref={ sectionRef }>
        {
          charts?.map((section) => (
            <Box
              key={ section.id }
              data-stats-section={ section.id }
              mb={ 8 }
              _last={{
                marginBottom: 0,
              }}
            >
              <Skeleton
                loading={ isPlaceholderData }
                mb={{ base: 3, lg: 4 }}
                display="inline-flex"
                alignItems="center"
                columnGap={ 2 }
              >
                <Flex
                  as="h2"
                  id={ getStatsSectionAnchorId(section.id) }
                  alignItems="center"
                  columnGap={ 2 }
                  scrollMarginTop={{ base: 20, lg: 24 }}
                  fontSize="15.5px"
                  fontWeight="semibold"
                >
                  <chakra.span data-section-title>{ section.title }</chakra.span>
                  { isGasTrackerEnabled && section.id === 'gas' && homeStatsQuery.data && homeStatsQuery.data.gas_prices && (
                    <GasInfoTooltip data={ homeStatsQuery.data } dataUpdatedAt={ homeStatsQuery.dataUpdatedAt }>
                      <IconSvg name="info" boxSize={ 5 } display="block" cursor="pointer" color="icon.secondary" _hover={{ color: 'hover' }}/>
                    </GasInfoTooltip>
                  ) }
                </Flex>
              </Skeleton>

              <Grid
                data-stats-section-charts
                templateColumns={{ base: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' }}
                css={{ '@media (min-width: 1200px)': { gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' } }}
                gap={{ base: 3, lg: 4 }}
              >
                { section.charts.map((chart) => {
                  if (isPlaceholderData) {
                    return (
                      <Card.Root key={ chart.id } p={ 4 } h="290px" gap={ 3 } aria-hidden>
                        <Skeleton loading h={ 4 } w="45%"/>
                        <Skeleton loading h={ 3 } w="75%"/>
                        <Skeleton loading flexGrow={ 1 }/>
                      </Card.Root>
                    );
                  }
                  const explorerChart = findExplorerChart(chart.id, hasStatsService, isPaxscanStats);
                  const href = { pathname: '/stats/[id]', query: { id: chart.id, ...(chain?.id ? { chain_id: chain.id } : {}) } } as const;
                  return explorerChart ? <ExplorerChartWidget href={ href } key={ chart.id } chart={ explorerChart } interval={ interval }/> : (
                    <ChartWidgetContainer
                      key={ chart.id }
                      id={ chart.id }
                      title={ chart.title }
                      description={ chart.description }
                      interval={ interval }
                      isPlaceholderData={ isPlaceholderData }
                      onLoadingError={ onLineError || handleChartLoadingError }
                      href={ href }
                    />
                  );
                }) }
              </Grid>
            </Box>
          ))
        }
      </section>
    </Box>
  );
};

export default ChartsWidgetsList;
