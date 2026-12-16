import { Box } from '@chakra-ui/react';
import React from 'react';

import type { PaginationParams } from './pagination/types';

import ActionBar from './ActionBar';
import Pagination from './pagination/Pagination';

type Props = {
  pagination: PaginationParams;
  text: React.ReactNode;
};

const StickyPaginationWithText = ({ pagination, text }: Props) => {
  return (
    <ActionBar>
      <Box minW={ 0 } data-list-summary>{ text }</Box>
      <Pagination ml="auto" { ...pagination }/>
    </ActionBar>
  );
};

export default StickyPaginationWithText;
