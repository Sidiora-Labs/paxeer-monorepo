import { Box } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import React from 'react';

import type { ResourceError } from 'lib/api/resources';
import type { SocketMessage } from 'lib/socket/types';
import type { RawTracesResponse } from 'types/api/rawTrace';

import useApiQuery from 'lib/api/useApiQuery';
import getQueryParamString from 'lib/router/getQueryParamString';
import useSocketChannel from 'lib/socket/useSocketChannel';
import useSocketMessage from 'lib/socket/useSocketMessage';
import { TX_RAW_TRACE } from 'stubs/tx';
import { Button } from 'toolkit/chakra/button';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import RawDataSnippet from 'ui/shared/RawDataSnippet';
import { ScanTableCard } from 'ui/shared/scan';
import TxPendingAlert from 'ui/tx/TxPendingAlert';
import TxSocketAlert from 'ui/tx/TxSocketAlert';

import type { TxQuery } from './useTxQuery';

interface Props {
  txQuery: TxQuery;
}

type TraceError = { message?: string };

const notReady = (error: ResourceError<TraceError> | null) =>
  error?.status === 503 && error.payload?.message === 'Trace is not ready yet';

const TraceResult = ({ data, loading }: { data?: RawTracesResponse; loading: boolean }) => {
  if (!loading && data?.length === 0) {
    return <span>No trace entries found.</span>;
  }

  const text = JSON.stringify(data, undefined, 4);
  return (
    <ScanTableCard title="Raw trace">
      <Box p={ 4 }>
        <RawDataSnippet data={ text } isLoading={ loading } textareaMaxHeight={{ base: 'var(--chakra-spacing-100)', lg: 'var(--chakra-sizes-xl)' }}/>
      </Box>
    </ScanTableCard>
  );
};

const TraceRequest = ({ hash, enabled }: { hash: string; enabled: boolean }) => {
  const query = useApiQuery<'general:tx_raw_trace', TraceError>('general:tx_raw_trace', {
    pathParams: { hash },
    queryOptions: {
      enabled,
      placeholderData: TX_RAW_TRACE,
      retry: (count, error) => count < 10 && notReady(error),
      retryDelay: 2000,
      refetchOnReconnect: false,
      refetchOnWindowFocus: false,
    },
  });

  if (notReady(query.error ?? query.failureReason)) {
    return (
      <Box role="status" p={ 4 }>
        Trace is not ready yet.
        { query.isError ?
          <Button size="sm" ml={ 2 } onClick={ () => void query.refetch() }>Try again</Button> :
          ' Checking again shortly.' }
      </Box>
    );
  }

  if (query.error?.status === 404 && query.error.payload?.message === 'Trace is no longer available') {
    return <Box role="status" p={ 4 }>The network keeps traces of recent transactions only.</Box>;
  }

  if (query.isError) {
    return <DataFetchAlert/>;
  }

  return <TraceResult data={ query.data } loading={ query.isPlaceholderData }/>;
};

const TracePanel = ({ hash, txQuery }: Props & { hash: string }) => {
  const [ isQueryEnabled, setIsQueryEnabled ] = React.useState(false);
  const [ rawTraces, setRawTraces ] = React.useState<RawTracesResponse>();
  const handleRawTraceMessage: SocketMessage.TxRawTrace['handler'] = React.useCallback((payload) => {
    setRawTraces(payload.raw_trace);
  }, [ ]);

  const enableQuery = React.useCallback(() => setIsQueryEnabled(true), []);

  const channel = useSocketChannel({
    topic: `transactions:${ hash }`,
    isDisabled: !hash || txQuery.isPlaceholderData || !txQuery.data?.status,
    onJoin: enableQuery,
    onSocketError: enableQuery,
  });
  useSocketMessage({
    channel,
    event: 'raw_trace',
    handler: handleRawTraceMessage,
  });

  if (!txQuery.isPending && !txQuery.isPlaceholderData && !txQuery.isError && !txQuery.data.status) {
    return txQuery.socketStatus ? <TxSocketAlert status={ txQuery.socketStatus }/> : <TxPendingAlert/>;
  }

  if (txQuery.isError) {
    return <DataFetchAlert/>;
  }

  // Unmounting the query stops any pending retries once a socket result arrives.
  if (rawTraces) {
    return <TraceResult data={ rawTraces } loading={ false }/>;
  }

  return <TraceRequest hash={ hash } enabled={ Boolean(hash) && Boolean(txQuery.data?.status) && isQueryEnabled }/>;
};

const TxRawTrace = ({ txQuery }: Props) => {
  const router = useRouter();
  const hash = getQueryParamString(router.query.hash);

  return <TracePanel key={ hash } hash={ hash } txQuery={ txQuery }/>;
};

export default TxRawTrace;
