import React from 'react';

import type { AddressTokenBalance } from 'types/api/address';

import config from 'configs/app';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import { EmptyState } from 'ui/shared/scan';

import ERC20TokensTable from './ERC20TokensTable';

type Props = {
  items: Array<Pick<AddressTokenBalance, 'token' | 'value'>> | undefined;
  isLoading: boolean;
  isError: boolean;
  top?: number;
};

const ERC20Tokens = ({ items, isLoading, isError, top }: Props) => {
  if (isError) {
    return <DataFetchAlert/>;
  }
  return items?.length ? (
    <ERC20TokensTable data={ items } top={ top ?? 0 } isLoading={ isLoading } hasAdditionalTokenTypes={ config.chain.additionalTokenTypes.length > 0 }/>
  ) : <EmptyState description="There are no tokens of the selected type."/>;
};

export default ERC20Tokens;
