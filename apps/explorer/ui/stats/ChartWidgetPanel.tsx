import { Box, chakra, Flex } from '@chakra-ui/react';
import React from 'react';

import type { StatsIntervalIds } from 'types/client/stats';

import { route, type Route } from 'nextjs-routes';

import { IconButton } from 'toolkit/chakra/icon-button';
import { Link } from 'toolkit/chakra/link';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { Tooltip } from 'toolkit/chakra/tooltip';
import type { TimeChartItem } from 'toolkit/components/charts';
import { ChartWidgetContent, useChartZoom } from 'toolkit/components/charts';
import { Hint } from 'toolkit/components/Hint/Hint';
import { chartStyles, useChartsConfig } from 'ui/shared/chart/config';
import HistoryStart from 'ui/shared/HistoryStart';
import IconSvg from 'ui/shared/IconSvg';
import { STATS_INTERVALS } from 'ui/stats/constants';

type Props = {
  id: string;
  title: string;
  description: string;
  interval: StatsIntervalIds;
  items?: Array<TimeChartItem>;
  units?: string;
  currentValue?: string;
  isLoading: boolean;
  isError: boolean;
  showMissingValue?: boolean;
  minPoints?: number;
  className?: string;
  href?: Route;
};

const ChartWidgetPanel = ({
  id,
  title,
  description,
  interval,
  items,
  units,
  currentValue,
  isLoading,
  isError,
  showMissingValue,
  minPoints = 3,
  className,
  href,
}: Props) => {
  const chartsConfig = useChartsConfig();
  const { zoomRange, handleZoom, handleZoomReset } = useChartZoom();
  const link = React.useRef<HTMLAnchorElement>(null);
  const pointerStart = React.useRef(0);
  const onPointerDown = React.useCallback((event: React.PointerEvent) => {
    pointerStart.current = event.clientX;
  }, []);
  // Keep the SVG above the stretched link for tooltip and drag selection.
  const onPlotClick = React.useCallback((event: React.MouseEvent) => {
    if (!event.defaultPrevented && Math.abs(event.clientX - pointerStart.current) < 4 && !(event.target as Element).closest('a,button')) {
      link.current?.click();
    }
  }, []);

  const charts = React.useMemo(() => {
    if (!items) {
      return [];
    }

    return [
      {
        id,
        name: 'Value',
        items,
        charts: chartsConfig,
        units,
      },
    ];
  }, [ id, items, chartsConfig, units ]);

  const hasNonEmptyCharts = charts.some((chart) => chart.items.length >= minPoints);

  return (
    <Box
      className={ className }
      data-chart-card={ id }
      display="flex"
      flexDirection="column"
      bg="surface"
      borderWidth="1"
      borderStyle="solid"
      borderColor="hairline"
      borderRadius="card"
      boxShadow="card"
      p={ 4 }
      h="290px"
      position="relative"
      _hover={ href ? { borderColor: 'accent' } : undefined }
      css={{ '& button, & a': { _motionReduce: { transitionProperty: 'none' } } }}
    >
      <Flex data-chart-card-header alignItems="flex-start" justifyContent="space-between" columnGap={ 3 } flexWrap="wrap">
        <Flex alignItems="center" columnGap={ 1.5 } minW={ 0 } flex="1 1 18ch">
          <Skeleton loading={ isLoading } fontSize="14px" fontWeight="semibold" minW={ 0 } overflowWrap="anywhere">
            <chakra.span data-chart-title>
              { title } ({ STATS_INTERVALS[interval].shortTitle })
            </chakra.span>
          </Skeleton>
          { description && (
            <Hint
              position="relative"
              zIndex={ 1 }
              label={ description }
              isLoading={ isLoading }
              boxSize={ 4 }
              flexShrink={ 0 }
              data-touch-inline
              css={{ '--touch-line-size': 'var(--chakra-line-heights-label)' }}
            />
          ) }
        </Flex>
        <Flex alignItems="center" columnGap={ 2 } flexShrink={ 0 } marginInlineStart="auto">
          { zoomRange && (
            <Tooltip content="Reset zoom">
              <IconButton
                zIndex={ 1 }
                aria-label="Reset zoom"
                size="md"
                variant="icon_background"
                onClick={ handleZoomReset }
              >
                <IconSvg name="repeat" boxSize={ 5 }/>
              </IconButton>
            </Tooltip>
          ) }
          { href && (
            <Link ref={ link } href={ route(href) } aria-label={ `View ${ title }` } data-chart-view
              position="static" _before={{ content: '""', position: 'absolute', inset: 0 }} data-touch-inline
              css={{ '--touch-line-size': 'var(--chakra-line-heights-label)' }}
              textStyle="text.xs" fontWeight="medium" display="inline-flex" alignItems="center" columnGap={ 1 }>
              View
              <IconSvg name="arrows/east-mini" boxSize={ 3 } transform="rotate(180deg)"/>
            </Link>
          ) }
        </Flex>
      </Flex>

      <Skeleton loading={ isLoading } fontSize="12.5px" color="text.muted" truncate mt={ 1 } title={ description } flexShrink={ 0 }>
        { description }
      </Skeleton>

      { (currentValue !== undefined || showMissingValue || isLoading) && (
        <Skeleton loading={ isLoading } mt={ 1 } fontSize="18px" fontWeight="semibold" color="text.primary" w="fit-content" minH="1lh" flexShrink={ 0 }>
          <chakra.span data-chart-value color={ currentValue === undefined ? 'text.muted' : undefined }>{ !isLoading && (currentValue ?? '—') }</chakra.span>
          { id === 'accountsGrowth' && !isLoading && currentValue !== undefined && <HistoryStart inline/> }
        </Skeleton>
      ) }

      <Box
        data-chart-surface
        display="flex"
        flexDirection="column"
        flexGrow={ 1 }
        mt={ 3 }
        minH={ 0 }
        position="relative"
        onPointerDown={ onPointerDown }
        onClick={ href ? onPlotClick : undefined }
        css={ chartStyles }
      >
        <ChartWidgetContent
          noWatermark
          charts={ charts }
          isError={ isError }
          isLoading={ isLoading }
          empty={ !hasNonEmptyCharts }
          handleZoom={ handleZoom }
          zoomRange={ zoomRange }
        />
      </Box>
    </Box>
  );
};

export default chakra(ChartWidgetPanel);
