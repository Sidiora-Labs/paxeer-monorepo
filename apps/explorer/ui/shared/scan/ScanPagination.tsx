import type { HTMLChakraProps } from '@chakra-ui/react';
import { chakra, Flex } from '@chakra-ui/react';
import React from 'react';

import type { PaginationParams } from 'ui/shared/pagination/types';

import { formatCount } from 'lib/formatMarket';
import { Button } from 'toolkit/chakra/button';
import { IconButton } from 'toolkit/chakra/icon-button';
import IconSvg from 'ui/shared/IconSvg';

export interface ScanPaginationProps extends PaginationParams, Omit<HTMLChakraProps<'nav'>, 'page' | 'direction'> {
  pageCount?: number;
  onLastPageClick?: () => void;
}

const ScanPagination = (props: ScanPaginationProps) => {
  const {
    page,
    pageCount,
    onNextPageClick,
    onPrevPageClick,
    onLastPageClick,
    resetPage,
    hasNextPage,
    canGoBackwards,
    isLoading,
    isVisible,
    hasPages,
    ...rest
  } = props;

  if (!isVisible) {
    return null;
  }

  const isFirstPage = page === 1;

  return (
    <Flex
      as="nav"
      alignItems="center"
      flexWrap="wrap"
      columnGap={ 1 }
      rowGap={ 1 }
      minW={ 0 }
      css={{ '& button:disabled': { opacity: 1, bg: 'raised', color: 'text.muted', cursor: 'not-allowed' } }}
      data-scan-pagination
      data-wrap-row
      { ...rest }
    >
      <Button
        variant="scan_control"
        size="xs"
        hideBelow="md"
        borderRadius="pill"
        onClick={ resetPage }
        disabled={ isFirstPage || isLoading }
        data-control="first"
      >
        First
      </Button>
      <IconButton
        aria-label="Previous page"
        variant="scan_control"
        borderRadius="pill"
        boxSize="30px"
        onClick={ onPrevPageClick }
        disabled={ !canGoBackwards || isLoading || isFirstPage }
        data-control="prev"
      >
        <IconSvg name="arrows/east-mini" boxSize={ 5 }/>
      </IconButton>
      <chakra.span
        fontSize="12.5px"
        h="30px"
        display="inline-flex"
        alignItems="center"
        color="text.secondary"
        borderWidth="var(--chakra-border-widths-1)"
        borderStyle="solid"
        borderColor="border.divider"
        borderRadius="pill"
        px={ 3 }
        py={ 1 }
        whiteSpace="nowrap"
        data-control="page"
      >
        <chakra.span hideBelow="md" whiteSpace="pre">Page </chakra.span>
        { pageCount === undefined ? formatCount(page) : `${ formatCount(page) } of ${ formatCount(pageCount) }` }
      </chakra.span>
      <IconButton
        aria-label="Next page"
        variant="scan_control"
        borderRadius="pill"
        boxSize="30px"
        onClick={ onNextPageClick }
        disabled={ !hasNextPage || isLoading }
        data-control="next"
      >
        <IconSvg name="arrows/east-mini" boxSize={ 5 } transform="rotate(180deg)"/>
      </IconButton>
      <Button
        variant="scan_control"
        size="xs"
        hideBelow="md"
        borderRadius="pill"
        onClick={ onLastPageClick }
        disabled={ !onLastPageClick || !hasNextPage || isLoading }
        data-control="last"
      >
        Last
      </Button>
    </Flex>
  );
};

export default React.memo(ScanPagination);
