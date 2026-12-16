import React from 'react';

import { route } from 'nextjs-routes';

import useApiQuery from 'lib/api/useApiQuery';
import { Link } from 'toolkit/chakra/link';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { SummaryItem } from 'ui/shared/scan';

interface Props {
  hash: string;
  id: string;
  onClick: () => void;
}

const TokenInstanceTransfersCount = ({ hash, id, onClick }: Props) => {
  const transfersCountQuery = useApiQuery('general:token_instance_transfers_count', {
    pathParams: { hash, id },
    queryOptions: {
      enabled: Boolean(hash && id),
      placeholderData: {
        transfers_count: 420,
      },
    },
  });

  if (transfersCountQuery.isError) {
    return null;
  }

  if (!transfersCountQuery.data?.transfers_count) {
    return null;
  }

  const url = transfersCountQuery.data.transfers_count > 0 ?
    route({ pathname: '/token/[hash]/instance/[id]', query: { hash, id, tab: 'token_transfers' } }) :
    undefined;

  return (
    <SummaryItem label={ <span title="Number of transfer for the token instance">Transfers</span> }>
      <Skeleton loading={ transfersCountQuery.isPlaceholderData } display="inline-block">
        <Link
          href={ url }
          onClick={ transfersCountQuery.data.transfers_count > 0 ? onClick : undefined }
        >
          { transfersCountQuery.data.transfers_count.toLocaleString() }
        </Link>
      </Skeleton>
    </SummaryItem>
  );
};

export default TokenInstanceTransfersCount;
