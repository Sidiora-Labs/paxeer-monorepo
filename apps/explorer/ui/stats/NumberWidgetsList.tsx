import { chakra, Grid } from '@chakra-ui/react';
import React from 'react';

import type * as stats from '@blockscout/stats-types';

import useApiQuery from 'lib/api/useApiQuery';
import { STATS_COUNTER } from 'stubs/stats';
import type { ScanStatDeltaDirection } from 'ui/shared/scan';
import { ScanStatCard } from 'ui/shared/scan';

import { formatCounterUnits, formatCounterValue } from './counterFormatting';
import ExplorerNumberWidgetsList from './ExplorerNumberWidgetsList';
import { getStatsCounterTitle, isHistoryCounter, selectServiceCounters } from './statsServiceLabels';
import useStatsService, { isPaxscanStats } from './useStatsService';

export { formatCounterUnits, formatCounterValue } from './counterFormatting';

export type CounterValueSemantics = 'absolute' | 'change';

interface Props {
  counters?: Array<stats.Counter>;
  counterSemantics?: Readonly<Record<string, CounterValueSemantics>>;
}

export function getCounterDeltaDirection(
  counter: stats.Counter,
  semantics: CounterValueSemantics = 'absolute',
): ScanStatDeltaDirection | undefined {
  if (semantics !== 'change') {
    return undefined;
  }

  const valueNum = Number(counter.value);

  if (!Number.isFinite(valueNum)) {
    return undefined;
  }

  return valueNum < 0 ? 'down' : 'up';
}

const ServiceNumberWidgetsList = ({ counterSemantics }: Props) => {
  const { data, isPlaceholderData, isError } = useApiQuery('stats:counters', {
    queryOptions: {
      placeholderData: { counters: Array(10).fill(STATS_COUNTER) },
    },
  });

  if (isError) {
    return null;
  }

  return (
    <Grid
      data-stats-number-widgets
      gridTemplateColumns={{
        base: 'repeat(2, minmax(0, 1fr))',
        lg: 'repeat(auto-fit, minmax(min(100%, max(calc((100% - 3 * var(--chakra-spacing-3)) / 4), 18ch)), 1fr))',
      }}
      gap={{ base: 2, lg: 3 }}
    >
      {
        data?.counters?.map((counter, index) => {
          if (counter.value == null || counter.value.trim() === '') {
            return null;
          }
          const direction = getCounterDeltaDirection(counter, counterSemantics?.[counter.id]);
          const text = `${ formatCounterValue(counter.value) }${ formatCounterUnits(counter.units) }`;

          return (
            <ScanStatCard
              key={ counter.id + (isPlaceholderData ? index : '') }
              label={ getStatsCounterTitle(counter) }
              value={ direction ? <chakra.span data-delta={ direction }>{ text }</chakra.span> : text }
              historical={ isHistoryCounter(counter.id) }
              hint={ counter.description }
              isLoading={ isPlaceholderData }
            />
          );
        })
      }
    </Grid>
  );
};

const NumberWidgetsList = (props: Props) => {
  const hasStatsService = useStatsService();
  if (isPaxscanStats) {
    return (
      <ExplorerNumberWidgetsList>
        { selectServiceCounters(props.counters).map(counter => (
          <ScanStatCard
            key={ counter.id }
            label={ getStatsCounterTitle(counter) }
            value={ Number(counter.value).toLocaleString() }
            historical={ isHistoryCounter(counter.id) }
            hint={ counter.description }
          />
        )) }
      </ExplorerNumberWidgetsList>
    );
  }
  return hasStatsService ? <ServiceNumberWidgetsList { ...props }/> : <ExplorerNumberWidgetsList/>;
};

export default NumberWidgetsList;
