import type { SystemStyleObject } from '@chakra-ui/react';
import { Box, Flex, chakra } from '@chakra-ui/react';
import React from 'react';

import { cardSurface, ScanCardContext } from 'ui/shared/scan/context';
import type { ScanTableCardProps } from 'ui/shared/scan/ScanTableCard';

export const LIST_TABLE_STYLES: SystemStyleObject = {
  '& th[aria-sort]': { color: 'accent' },
  '& td[data-is-numeric]': { textAlign: 'right', fontVariantNumeric: 'tabular-nums' },
  '& th:first-of-type, & td:first-of-type': { position: 'sticky', left: 0, bg: 'surface', zIndex: 1 },
  '& tbody tr:last-of-type td': { borderBottomWidth: '1px' },
  '& [data-entity-kind=address], & [data-entity-kind=tx], & [data-entity-kind=block]': { fontFamily: 'mono', fontVariantNumeric: 'tabular-nums' },
  '& button[aria-label=copy]': { opacity: 1 },
  '& button[aria-label=copy] > svg': { opacity: { base: 1, lg: 0 } },
  '& button[aria-label=copy]:focus-visible': { opacity: 1, transitionProperty: 'none' },
  '& tr:hover button[aria-label=copy] > svg, & tr:focus-within button[aria-label=copy] > svg': { opacity: 1 },
};

interface Props extends ScanTableCardProps {
  keepActionsInline?: boolean;
  isLoading?: boolean;
}

const ListPage = ({ title, note, actions, pagination, showRows, children, className, keepActionsInline, isLoading }: Props) => {
  const nested = React.useContext(ScanCardContext);
  const gutter = nested ? 0 : 4;

  return (
    <ScanCardContext.Provider value>
      <Box className={ className } data-list-page minW={ 0 } overflow="clip" { ...(!nested && cardSurface) } color="text.primary" aria-busy={ isLoading }>
        <Flex
          data-header
          align="center"
          justify="space-between"
          wrap={ keepActionsInline ? { base: 'wrap', lg: 'nowrap' } : 'wrap' }
          gap={ 3 }
          px={ gutter }
          py={ 3 }
          minH="62px"
        >
          <Box minW={ 0 }>
            <chakra.p fontSize="14.5px" data-title>{ title }</chakra.p>
            { note && <chakra.p fontSize="12.5px" color="text.muted" data-note>{ note }</chakra.p> }
          </Box>
          <Flex data-actions alignItems="center" flexWrap="wrap" gap={ 2 } flexShrink={ keepActionsInline ? 0 : undefined }>
            { actions }
            { pagination && <Box data-header-pagination>{ pagination }</Box> }
          </Flex>
        </Flex>
        <Box
          data-body
          css={{ '& [data-list-item-mobile]': { px: gutter } }}
          overflowX="auto"
          maxW="100%"
          _focusVisible={{ outline: '2px solid', outlineColor: 'focusRing', outlineOffset: '-2px' }}
        >
          { children }
        </Box>
        { (showRows || pagination) && (
          <Flex
            data-footer
            align="center"
            justify="space-between"
            wrap="wrap"
            gap={ 3 }
            px={ gutter }
            py={ 3 }
            borderTopWidth="1px"
            borderColor="hairline"
            visibility={ isLoading ? 'hidden' : undefined }
          >
            <Box data-footer-rows>{ showRows }</Box>
            <Box data-footer-pagination>{ pagination }</Box>
          </Flex>
        ) }
      </Box>
    </ScanCardContext.Provider>
  );
};

export default ListPage;
