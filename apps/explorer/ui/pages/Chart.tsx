import { Box, Card, createListCollection, Flex } from '@chakra-ui/react';
import type { NextRouter } from 'next/router';
import { useRouter } from 'next/router';
import React from 'react';

import { Resolution } from '@blockscout/stats-types';
import type { StatsIntervalIds } from 'types/client/stats';
import { StatsIntervalId } from 'types/client/stats';

import { route } from 'nextjs-routes';

import config from 'configs/app';
import { useMultichainContext } from 'lib/contexts/multichain';
import throwOnResourceLoadError from 'lib/errors/throwOnResourceLoadError';
import useIsMobile from 'lib/hooks/useIsMobile';
import * as metadata from 'lib/metadata';
import * as mixpanel from 'lib/mixpanel/index';
import useRoutedChainSelect from 'lib/multichain/useRoutedChainSelect';
import getQueryParamString from 'lib/router/getQueryParamString';
import { Button } from 'toolkit/chakra/button';
import { Link } from 'toolkit/chakra/link';
import type { SelectOption } from 'toolkit/chakra/select';
import { Select } from 'toolkit/chakra/select';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { ChartWidgetContent, useChartZoom } from 'toolkit/components/charts';
import ChartMenu from 'toolkit/components/charts/parts/ChartMenu';
import { isBrowser } from 'toolkit/utils/isBrowser';
import ChainSelect from 'ui/multichain/components/ChainSelect';
import TextAd from 'ui/shared/ad/TextAd';
import isCustomAppError from 'ui/shared/AppError/isCustomAppError';
import { chartStyles, useChartsConfig } from 'ui/shared/chart/config';
import useChartQuery from 'ui/shared/chart/useChartQuery';
import CopyToClipboard from 'ui/shared/CopyToClipboard';
import IconSvg from 'ui/shared/IconSvg';
import { ScanSectionTabs, TitleRow } from 'ui/shared/scan';
import ChartFigures from 'ui/stats/ChartFigures';
import { STATS_INTERVALS, STATS_RESOLUTIONS } from 'ui/stats/constants';
import { EXPLORER_CHARTS } from 'ui/stats/explorerCharts';
import { useExplorerChart } from 'ui/stats/ExplorerChartWidget';
import useStatsService from 'ui/stats/useStatsService';

const intervalTabs = Object.entries(STATS_INTERVALS).map(([ id, range ]) => ({ id, title: range.shortTitle }));

const DEFAULT_RESOLUTION = Resolution.DAY;

const getIntervalByResolution = (resolution: Resolution): StatsIntervalIds => {
  switch (resolution) {
    case 'DAY':
      return 'oneMonth';
    case 'WEEK':
      return 'oneMonth';
    case 'MONTH':
      return 'oneYear';
    case 'YEAR':
      return 'all';
    default:
      return 'oneMonth';
  }
};

const getIntervalFromQuery = (router: NextRouter): StatsIntervalIds | undefined => {
  const intervalFromQuery = getQueryParamString(router.query.interval);

  if (!intervalFromQuery || !Object.values(StatsIntervalId).includes(intervalFromQuery as StatsIntervalIds)) {
    return undefined;
  }

  return intervalFromQuery as StatsIntervalIds;
};

const getResolutionFromQuery = (router: NextRouter) => {
  const resolutionFromQuery = getQueryParamString(router.query.resolution);

  if (!resolutionFromQuery || !Resolution[resolutionFromQuery as keyof typeof Resolution]) {
    return DEFAULT_RESOLUTION;
  }

  return resolutionFromQuery as Resolution;
};

const Chart = () => {
  const router = useRouter();
  const id = getQueryParamString(router.query.id);
  const intervalFromQuery = getIntervalFromQuery(router);
  const resolutionFromQuery = getResolutionFromQuery(router);
  const defaultResolution = resolutionFromQuery || DEFAULT_RESOLUTION;
  const [ intervalState, setIntervalState ] = React.useState<StatsIntervalIds | undefined>(intervalFromQuery);
  const [ resolution, setResolution ] = React.useState<Resolution>(defaultResolution);
  const { zoomRange, handleZoom, handleZoomReset } = useChartZoom();

  const interval = intervalState || getIntervalByResolution(resolution);

  const ref = React.useRef<HTMLDivElement>(null);

  const isMobile = useIsMobile();
  const isInBrowser = isBrowser();
  const chartsConfig = useChartsConfig();
  const chainSelect = useRoutedChainSelect();
  const multichainContext = useMultichainContext();

  const onIntervalChange = React.useCallback((interval: string) => {
    setIntervalState(interval as StatsIntervalIds);
    router.push(
      {
        pathname: router.pathname,
        query: { ...router.query, interval },
      },
      undefined,
      { shallow: true },
    );
  }, [ setIntervalState, router ]);

  const onResolutionChange = React.useCallback(({ value }: { value: Array<string> }) => {
    setResolution(value[0] as Resolution);
    router.push({
      pathname: router.pathname,
      query: { ...router.query, resolution: value[0] },
    },
    undefined,
    { shallow: true },
    );
  }, [ setResolution, router ]);

  const handleReset = React.useCallback(() => {
    handleZoomReset();
    onResolutionChange({ value: [ DEFAULT_RESOLUTION ] });
  }, [ handleZoomReset, onResolutionChange ]);

  const hasStatsService = useStatsService();
  const fallback = hasStatsService ? undefined : EXPLORER_CHARTS.find((chart) => chart.id === id);
  const explorer = useExplorerChart(fallback, interval);
  const service = useChartQuery(id, resolution, interval, !fallback);
  const { lineQuery } = service;
  const info = fallback ?? service.info;
  const items = fallback ? explorer.items : service.items;
  const isLoading = fallback ? explorer.query.isPending : lineQuery.isPlaceholderData;
  const isError = fallback ? explorer.query.isError : lineQuery.isError;
  const minPoints = fallback ? 2 : 3;

  const charts = React.useMemo(() => {
    if (!info || !items) {
      return [];
    }

    return [
      {
        id: info.id,
        name: 'Value',
        items,
        charts: chartsConfig,
        units: info.units,
      },
    ];
  }, [ chartsConfig, info, items ]);

  const hasNonEmptyCharts = charts.some((chart) => chart.items.length >= minPoints);

  React.useEffect(() => {
    if (info && !config.meta.seo.enhancedDataEnabled) {
      metadata.update({ pathname: '/stats/[id]', query: { id } }, info);
    }
  }, [ info, id ]);

  const onShare = React.useCallback(async() => {
    mixpanel.logEvent(mixpanel.EventTypes.PAGE_WIDGET, { Type: 'Share chart', Info: id });
    try {
      await window.navigator.share({
        title: info?.title,
        text: info?.description,
        url: window.location.href,
      });
    } catch (error) {}
  }, [ info, id ]);

  if (!fallback && lineQuery.isError) {
    if (isCustomAppError(lineQuery.error)) {
      throwOnResourceLoadError({ resource: 'stats:line', error: lineQuery.error, isError: true });
    }
  }

  const hasItems = Boolean(items?.length);

  const isInfoLoading = !info && isLoading;

  const shareButton = (
    <Button
      size="sm"
      variant="outline"
      onClick={ onShare }
      loadingSkeleton={ isLoading }
    >
      <IconSvg name="share" w={ 4 } h={ 4 }/>
      Share
    </Button>
  );

  const backLink = route({ pathname: '/stats', query: multichainContext?.chain ? { chain_id: multichainContext.chain.id } : {} });

  const resolutionCollection = React.useMemo(() => {
    const resolutions = lineQuery.data?.info?.resolutions || [];
    const items = STATS_RESOLUTIONS
      .filter((resolution) => resolutions.includes(resolution.id))
      .map((resolution) => ({ value: resolution.id, label: resolution.title }));

    return createListCollection<SelectOption>({ items });
  }, [ lineQuery.data?.info?.resolutions ]);

  return (
    <>
      <TitleRow
        kind={ <Skeleton loading={ isInfoLoading }>{ info?.title || lineQuery.data?.info?.title || '' }</Skeleton> }
        icon={ <IconSvg name="pie_chart" boxSize={ 6 }/> }
        actions={ (
          <Link fontSize="13px" href={ backLink }>
            <IconSvg name="arrows/east-mini" boxSize={ 4 }/> Charts &amp; stats
          </Link>
        ) }
      />
      <Flex my={ 4 } alignItems="center" justifyContent="space-between" wrap="wrap" gap={ 2 }>
        <Skeleton loading={ isInfoLoading } color="text.muted" fontSize="14px">{ info?.description || lineQuery.data?.info?.description }</Skeleton>
        <TextAd/>
      </Flex>
      <Card.Root p={ 4 } mb={ 5 }>
        <Flex alignItems="center" gap={ 3 } flexWrap="wrap" minW={ 0 }>
          { multichainContext?.chain && (
            <ChainSelect
              value={ chainSelect.value }
              onValueChange={ chainSelect.onValueChange }
              loading={ isInfoLoading }
            />
          ) }
          { (
            (info?.resolutions && info?.resolutions.length > 1) ||
            (!info && lineQuery.data?.info?.resolutions && lineQuery.data?.info?.resolutions.length > 1)
          ) && (
            <Flex alignItems="center" gap={ 3 }>
              <Skeleton loading={ isInfoLoading }>
                { isMobile ? 'Res.' : 'Resolution' }
              </Skeleton>
              <Select
                collection={ resolutionCollection }
                placeholder="Select resolution"
                triggerProps={{ 'aria-label': 'Resolution' }}
                value={ [ resolution ] }
                onValueChange={ onResolutionChange }
                w={{ base: 'fit-content', lg: 'var(--chakra-spacing-40)' }}
                loading={ isInfoLoading }
              />
            </Flex>
          ) }
          { (Boolean(zoomRange)) && (
            <Button
              variant="link"
              onClick={ handleReset }
              aria-label="Reset chart"
              display="flex"
              alignItems="center"
              gap={ 2 }
            >
              <IconSvg name="repeat" w={ 5 } h={ 5 }/>
              { !isMobile && 'Reset' }
            </Button>
          ) }
          <Box ml="auto" minW={ 0 } maxW="100%" order={{ base: 1, lg: 0 }} w={{ base: '100%', lg: 'auto' }}>
            <ScanSectionTabs items={ intervalTabs } value={ interval } onValueChange={ onIntervalChange }/>
          </Box>
          { /* TS thinks window.navigator.share can't be undefined, but it can */ }
          { /* eslint-disable-next-line @typescript-eslint/no-explicit-any */ }
          { !isMobile && (isInBrowser && ((window.navigator.share as any) ?
            shareButton :
            (
              <CopyToClipboard
                text={ config.app.origin + router.basePath + router.asPath }
                type="link"
                ml={ 0 }
                borderRadius="base"
                variant="icon_background"
                size="md"
                boxSize={ 8 }
                px={ 0 }
              />
            )
          )) }
          { (hasItems || isLoading) && (
            <ChartMenu
              charts={ charts }
              title={ info?.title || '' }
              description={ info?.description || '' }
              isLoading={ isLoading }
              chartRef={ ref }
              resolution={ resolution }
              zoomRange={ zoomRange }
              handleZoom={ handleZoom }
              handleZoomReset={ handleZoomReset }
              chartUrl={ isMobile ? window.location.href : undefined }
            />
          ) }
        </Flex>
        <Flex
          css={ chartStyles }
          ref={ ref }
          flexGrow={ 1 }
          h="50dvh"
          mt={ 3 }
          position="relative"
        >
          <ChartWidgetContent
            noWatermark
            isError={ isError }
            charts={ charts }
            isEnlarged
            isLoading={ isLoading }
            zoomRange={ zoomRange }
            handleZoom={ handleZoom }
            empty={ !hasNonEmptyCharts }
            emptyText="No data for the selected resolution & interval."
            resolution={ resolution }
          />
        </Flex>
      </Card.Root>
      { items && items.length > 0 && (
        <ChartFigures key={ `${ id }-${ interval }-${ resolution }` } items={ items } units={ info?.units }/>
      ) }
    </>
  );
};

export default Chart;
