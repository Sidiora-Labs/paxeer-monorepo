import React from 'react';

import type { QueryWithPagesResult } from 'ui/shared/pagination/useQueryWithPages';
import useRedirectForInvalidAuthToken from 'ui/snippets/auth/useRedirectForInvalidAuthToken';
import TxsWithFrontendSorting from 'ui/txs/TxsWithFrontendSorting';

type Props = {
  query: QueryWithPagesResult<'general:txs_watchlist'>;
  standalone?: boolean;
  filter?: React.ReactNode;
  top?: number;
};

const TxsWatchlist = ({ query, top, standalone, filter }: Props) => {
  useRedirectForInvalidAuthToken();
  return <TxsWithFrontendSorting standalone={ standalone } filter={ filter } query={ query } top={ top }/>;
};

export default TxsWatchlist;
