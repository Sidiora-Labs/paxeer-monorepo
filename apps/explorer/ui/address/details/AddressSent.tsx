import { Flex } from '@chakra-ui/react';
import React from 'react';

import useApiQuery from 'lib/api/useApiQuery';
import { HashCell, SummaryItem } from 'ui/shared/scan';
import TimeWithTooltip from 'ui/shared/time/TimeWithTooltip';

interface Props {
  hash: string;
  first?: boolean;
}

export default function AddressSent({ hash, first }: Props) {
  const query = useApiQuery('general:address_txs', {
    pathParams: { hash },
    queryParams: { filter: 'from', ...first && { sort: 'block_number', order: 'asc' } },
    queryOptions: { retry: false },
  });
  const tx = query.data?.items[0];

  if (!tx || tx.from.hash.toLowerCase() !== hash.toLowerCase()) {
    return null;
  }

  return (
    <SummaryItem label={ first ? 'First transaction sent' : 'Latest transaction sent' }>
      <Flex gap={ 2 } wrap="wrap" align="center">
        <HashCell hash={ tx.hash }/>
        <TimeWithTooltip timestamp={ tx.timestamp } color="text.muted"/>
      </Flex>
    </SummaryItem>
  );
}
