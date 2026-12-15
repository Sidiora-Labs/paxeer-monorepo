import React from 'react';

import { TX_BLOB } from 'stubs/blobs';
import { generateListStub } from 'stubs/utils';
import DataListDisplay from 'ui/shared/DataListDisplay';
import useQueryWithPages from 'ui/shared/pagination/useQueryWithPages';
import { TableCard } from 'ui/shared/scan';

import TxBlobsTable from './blobs/TxBlobsTable';
import TxPendingAlert from './TxPendingAlert';
import TxSocketAlert from './TxSocketAlert';
import type { TxQuery } from './useTxQuery';

interface Props {
  txQuery: TxQuery;
}

const TxBlobs = ({ txQuery }: Props) => {
  const { data, isPlaceholderData, isError, pagination } = useQueryWithPages({
    resourceName: 'general:tx_blobs',
    pathParams: { hash: txQuery.data?.hash },
    options: {
      enabled: !txQuery.isPlaceholderData && Boolean(txQuery.data?.hash) && Boolean(txQuery.data?.status),
      placeholderData: generateListStub<'general:tx_blobs'>(TX_BLOB, 3, { next_page_params: null }),
    },
  });

  if (!txQuery.isPending && !txQuery.isPlaceholderData && !txQuery.isError && !txQuery.data.status) {
    return txQuery.socketStatus ? <TxSocketAlert status={ txQuery.socketStatus }/> : <TxPendingAlert/>;
  }

  const content = data ? (
    <TxBlobsTable data={ data.items } isLoading={ isPlaceholderData } top={ 0 }/>
  ) : null;

  return (
    <TableCard summary="Blobs" pagination={ pagination.isVisible ? pagination : undefined }>
      <DataListDisplay
        isError={ isError || txQuery.isError }
        itemsNum={ data?.items.length }
        emptyText="There are no blobs for this transaction."
      >
        { content }
      </DataListDisplay>
    </TableCard>
  );
};

export default TxBlobs;
