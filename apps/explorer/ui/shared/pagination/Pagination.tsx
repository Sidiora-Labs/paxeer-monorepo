import type { HTMLChakraProps } from '@chakra-ui/react';
import { Flex } from '@chakra-ui/react';
import React from 'react';
import { createPortal } from 'react-dom';

import type { PaginationParams } from './types';

import { Skeleton } from 'toolkit/chakra/skeleton';
import { ListFooterContext } from 'ui/shared/scan/context';
import ScanPagination from 'ui/shared/scan/ScanPagination';

interface Props extends PaginationParams, Omit<HTMLChakraProps<'div'>, 'page' | 'direction'> {
  pageCount?: number;
  onLastPageClick?: () => void;
  showRows?: React.ReactNode;
  reserveSpace?: boolean;
}

const Pagination = (props: Props) => {
  const { showRows, page, hasPages, isLoading, isVisible, className, reserveSpace, ...rest } = props;

  const footer = React.useContext(ListFooterContext);

  if (!isVisible && !reserveSpace) {
    return null;
  }

  const showSkeleton = page === 1 && !hasPages && isLoading;

  const controls = (
    <Skeleton loading={ showSkeleton }>
      <ScanPagination
        { ...rest }
        page={ page }
        hasPages={ hasPages }
        isLoading={ isLoading }
        isVisible={ isVisible || Boolean(reserveSpace) }
      />
    </Skeleton>
  );

  return (
    <Flex alignItems="center" gap={ 3 } wrap="wrap" className={ className } data-pagination visibility={ isVisible ? undefined : 'hidden' }>
      { controls }
      { !footer && showRows }
      { footer && isVisible && createPortal(
        <Flex data-footer align="center" justify="space-between" wrap="wrap" gap={ 3 } px={ 4 } py={ 3 } borderTopWidth="1px" borderColor="hairline">
          { showRows }
          <Flex ml="auto" data-footer-pagination>{ controls }</Flex>
        </Flex>,
        footer,
      ) }
    </Flex>
  );
};

export default React.memo(Pagination);
