import { Box, Flex, Text } from '@chakra-ui/react';
import React from 'react';

import type { Log } from 'types/api/log';

import { LOG } from 'stubs/log';
import { generateListStub } from 'stubs/utils';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import { LogVerificationGroup } from 'ui/shared/logs/LogVerification';
import useQueryWithPages from 'ui/shared/pagination/useQueryWithPages';
import { formatScanTableCount, ScanPagination, EmptyState } from 'ui/shared/scan';
import TxPendingAlert from 'ui/tx/TxPendingAlert';
import TxSocketAlert from 'ui/tx/TxSocketAlert';

import TxLogCard from './TxLogCard';
import type { TxQuery } from './useTxQuery';

interface Props {
  txQuery: TxQuery;
  logsFilter?: (log: Log) => boolean;
}

const TxLogs = ({ txQuery, logsFilter }: Props) => {
  const { data, isPlaceholderData, isError, pagination } = useQueryWithPages({
    resourceName: 'general:tx_logs',
    pathParams: { hash: txQuery.data?.hash },
    options: {
      enabled: !txQuery.isPlaceholderData && Boolean(txQuery.data?.hash) && Boolean(txQuery.data?.status),
      placeholderData: generateListStub<'general:tx_logs'>(LOG, 3, { next_page_params: null }),
    },
  });

  if (!txQuery.isPending && !txQuery.isPlaceholderData && !txQuery.isError && !txQuery.data.status) {
    return txQuery.socketStatus ? <TxSocketAlert status={ txQuery.socketStatus }/> : <TxPendingAlert/>;
  }

  if (isError || txQuery.isError) {
    return <DataFetchAlert/>;
  }

  let items: Array<Log> = [];

  if (data?.items) {
    if (isPlaceholderData) {
      items = data?.items;
    } else {
      items = logsFilter ? data.items.filter(logsFilter) : data.items;
    }
  }

  if (!items.length) {
    return <EmptyState description={ <span>There are no logs for this transaction.</span> }/>;
  }

  return (
    <Flex direction="column" gap={ 3 } data-receipt-logs>
      <Flex align="center" justify="space-between" gap={ 2 } wrap="wrap">
        <Box>
          <Text data-title>Transaction receipt event logs</Text>
          <Text color="text.muted" fontSize="12.5px" data-note>
            { formatScanTableCount({
              kind: pagination.isVisible ? 'more_than' : 'total',
              value: items.length,
              itemsName: items.length === 1 ? 'log' : 'logs',
            }) }
          </Text>
        </Box>
        <ScanPagination { ...pagination }/>
      </Flex>
      <LogVerificationGroup logs={ items }>
        { items.map((item, index) => (
          <TxLogCard key={ index } log={ item } isLoading={ isPlaceholderData } isScilla={ txQuery.data?.zilliqa?.is_scilla }/>
        )) }
      </LogVerificationGroup>
      <ScanPagination { ...pagination } ml="auto"/>
    </Flex>
  );
};

export default TxLogs;
