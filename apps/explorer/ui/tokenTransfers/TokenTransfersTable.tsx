import React from 'react';

import type { TokenTransfer } from 'types/api/tokenTransfer';
import type { ClusterChainConfig } from 'types/multichain';

import Transfers from 'ui/token/TokenTransfer/TokenTransferTable';

interface Props {
  items?: Array<TokenTransfer>;
  top: number;
  isLoading?: boolean;
  chainData?: ClusterChainConfig;
}

const TokenTransferTable = ({ items, top, isLoading, chainData }: Props) => {
  return <Transfers data={ items ?? [] } top={ top } isLoading={ isLoading } chainData={ chainData } showSocketInfo={ false }/>;
};

export default React.memo(TokenTransferTable);
