import { Box, chakra, Flex } from '@chakra-ui/react';
import React from 'react';

import HistoryStart from 'ui/shared/HistoryStart';

export type ScanTableCountKind = 'more_than' | 'total' | 'latest';

export interface ScanTableCount {
  kind: ScanTableCountKind;
  value: number;
  itemsName: string;
  shownValue?: number;
}

export interface ScanTableCardProps {
  title: React.ReactNode;
  historical?: boolean;
  note?: React.ReactNode;
  actions?: React.ReactNode;
  pagination?: React.ReactNode;
  showRows?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export function formatScanTableCount({ kind, value, itemsName, shownValue }: ScanTableCount): string {
  const name = value === 1 ? itemsName.replace(/ies$/, 'y').replace(/s$/, '') : itemsName;
  switch (kind) {
    case 'total':
      return `A total of ${ value.toLocaleString() } ${ name } found`;
    case 'latest':
      return `Latest ${ (shownValue ?? value).toLocaleString() } from a total of ${ value.toLocaleString() } ${ name }`;
    case 'more_than':
      return `More than ${ value.toLocaleString() } ${ name } found`;
  }
}

// The card body holds either a desktop table, which keeps its own edge-to-edge rules and scrolls
// inside the body, or the mobile list items, which carry no gutter of their own and would otherwise
// sit flush against the card border on a narrow screen.
const BODY_GUTTER = {
  '& tr > :first-child:is(th, td)': {
    position: { base: 'sticky', md: 'static' },
    left: 0,
    zIndex: 1,
    bg: 'inherit',
  },
  '& [data-action-bar]': {
    mt: 0,
    mx: 0,
    px: 4,
    width: '100%',
  },
  '&:has([data-token-transfer-table])': {
    overflow: 'visible',
  },
  '& [data-list-item-mobile]': {
    px: '4',
  },
};

const ScanTableCard = ({ title, historical, note, actions, pagination, showRows, children, className }: ScanTableCardProps) => {
  const hasFooter = Boolean(showRows || pagination);

  return (
    <Box
      className={ className }
      data-scan-table-card
      bg="bg.surface"
      borderWidth="var(--chakra-border-widths-1)"
      borderStyle="solid"
      borderColor="border.divider"
      borderRadius="card"
      boxShadow="card"
      overflow="clip"
    >
      <Flex
        data-header
        alignItems="center"
        minH="62px"
        justifyContent="space-between"
        flexWrap="wrap"
        columnGap={ 3 }
        rowGap={ 3 }
        px={ 4 }
        py={ 3 }
        minW={ 0 }
      >
        <Box minW={ 0 }>
          <chakra.p textStyle="sm" fontWeight="medium" color="text.primary" data-title>{ title }</chakra.p>
          { historical && <HistoryStart/> }
          { note && <chakra.p textStyle="xs" color="text.muted" data-note>{ note }</chakra.p> }
        </Box>
        <Flex alignItems="center" flexWrap="wrap" columnGap={ 2 } rowGap={ 2 } minW={ 0 } data-actions>
          { actions }
          { pagination && (
            <Box data-header-pagination>{ pagination }</Box>
          ) }
        </Flex>
      </Flex>
      <Box data-body overflowX="auto" maxW="100%" css={ BODY_GUTTER }>
        { children }
      </Box>
      { hasFooter && (
        <Flex
          data-footer
          alignItems="center"
          justifyContent="space-between"
          flexWrap="wrap"
          columnGap={ 3 }
          rowGap={ 3 }
          px={ 4 }
          py={ 3 }
          borderTopWidth="var(--chakra-border-widths-1)"
          borderStyle="solid"
          borderColor="border.divider"
        >
          <Box minW={ 0 } data-footer-rows>{ showRows }</Box>
          <Box minW={ 0 } data-footer-pagination>{ pagination }</Box>
        </Flex>
      ) }
    </Box>
  );
};

export default React.memo(ScanTableCard);
