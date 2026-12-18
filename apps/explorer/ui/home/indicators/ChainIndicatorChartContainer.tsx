import { chakra, Box } from '@chakra-ui/react';
import dynamic from 'next/dynamic';
import React from 'react';

import type { TimeChartData } from 'toolkit/components/charts/types';

import { Skeleton } from 'toolkit/chakra/skeleton';
import DataFetchAlert from 'ui/shared/DataFetchAlert';

const ChainIndicatorChartContent = dynamic(() => import('./ChainIndicatorChartContent'), {
  ssr: false,
  loading: () => <Skeleton loading w="full" h="full"/>,
});

type Props = {
  data: TimeChartData;
  isError: boolean;
  isPending: boolean;
  caption?: string;
};

const ChainIndicatorChartContainer = ({ data, isError, isPending, caption }: Props) => {

  if (isPending) {
    return <Skeleton loading w="full" h="full"/>;
  }

  if (isError) {
    return <DataFetchAlert fontSize="xs"/>;
  }

  if (!data[0] || data[0].items.length < 2) {
    return <chakra.span textStyle="small" color="text.muted" aria-label="Network chart unavailable">—</chakra.span>;
  }

  return (
    <Box h="full" w="full" minW={ 0 }>
      <ChainIndicatorChartContent data={ data } caption={ caption }/>
    </Box>
  );
};

export default React.memo(ChainIndicatorChartContainer);
