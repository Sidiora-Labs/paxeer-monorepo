import React from 'react';

import DataListDisplay from 'ui/shared/DataListDisplay';
import { TableCard } from 'ui/shared/scan';
import TxPendingAlert from 'ui/tx/TxPendingAlert';
import TxSocketAlert from 'ui/tx/TxSocketAlert';

import TxAuthorizationsTable from './authorizations/TxAuthorizationsTable';
import type { TxQuery } from './useTxQuery';

interface Props {
  txQuery: TxQuery;
}

const TxAuthorizations = ({ txQuery }: Props) => {

  if (!txQuery.isPlaceholderData && !txQuery.isError && !txQuery.data?.status) {
    return txQuery.socketStatus ? <TxSocketAlert status={ txQuery.socketStatus }/> : <TxPendingAlert/>;
  }

  const content = (
    <TxAuthorizationsTable data={ txQuery.data?.authorization_list } isLoading={ txQuery.isPlaceholderData }/>
  );

  return (
    <TableCard summary="Authorizations">
      <DataListDisplay
        isError={ txQuery.isError }
        itemsNum={ txQuery.data?.authorization_list?.length }
        emptyText="There are no authorizations for this transaction."
      >
        { content }
      </DataListDisplay>
    </TableCard>
  );
};

export default TxAuthorizations;
