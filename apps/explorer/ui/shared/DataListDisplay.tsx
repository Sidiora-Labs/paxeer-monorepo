import { Box, Flex, chakra } from '@chakra-ui/react';
import React from 'react';

import type { EmptyStateProps } from 'toolkit/chakra/empty-state';
import { IconButton } from 'toolkit/chakra/icon-button';
import breakpoints from 'toolkit/theme/foundations/breakpoints';

import DataFetchAlert from './DataFetchAlert';
import IconSvg from './IconSvg';
import { cardSurface, ListFooterContext, ScanCardContext } from './scan/context';
import EmptyState from './scan/EmptyState';

export type Props = {
  isError: boolean;
  itemsNum?: number;
  emptyText?: React.ReactNode;
  actionBar?: React.ReactNode;
  showActionBarIfEmpty?: boolean;
  showActionBarIfError?: boolean;
  children: React.ReactNode;
  className?: string;
  hasActiveFilters?: boolean;
  emptyStateProps?: EmptyStateProps;
};

const ListEmpty = ({ emptyStateProps, hasActiveFilters, emptyText }: Props) => {
  const { title, description, term, icon, type, children, ...rest } = emptyStateProps ?? {};
  const defaults = { stats: 'Collecting data', coming_soon: 'Coming soon', query: hasActiveFilters ? 'No results' : undefined };
  const message = hasActiveFilters && term ? `Couldn’t find any ${ term } that matches your query.` : emptyText;

  return (
    <Box { ...rest }>
      <EmptyState
        title={ title ?? defaults[type ?? 'query'] }
        description={ description ?? message ?? 'No records are available.' }
        icon={ icon }
      />
      { children }
    </Box>
  );
};

// Older pages can pass separate mobile controls alongside an ActionBar, or put them inside it.
// Keep one mounted set of controls so changing the viewport cannot discard a filter draft.
const ListHeader = ({ actionBar, itemsNum }: Pick<Props, 'actionBar' | 'itemsNum'>) => {
  const [ expanded, setExpanded ] = React.useState(false);
  const controlsId = React.useId();
  const toggle = React.useCallback(() => setExpanded(open => !open), []);

  return (
    <Flex
      data-list-header
      align="center"
      gap={ 2 }
      wrap="wrap"
      px={ 4 }
      py={ 3 }
      minH="62px"
      fontSize="14.5px"
      bg="surface"
      position="sticky"
      top={ 0 }
      zIndex="docked"
      css={{
        '&:has([data-list-summary]) > [data-list-count]': { display: 'none' },
        '&:not(:has([data-list-controls] :is(button, input, a):not([data-pagination] *))) > button': { display: 'none' },
        '& [data-action-bar]': { position: 'static', p: 0, m: 0, minH: 0, width: 'auto', flex: 1, boxShadow: 'none' },
        '& [data-pagination]': { ml: 'auto' },
        '& [data-action-bar]:not(:has([data-list-summary]))': { justifyContent: 'flex-end' },
        '& [data-list-controls] > *': { m: 0, minW: 0, maxW: '100%' },
      }}
    >
      { itemsNum !== undefined && (
        <Box data-list-count>{ itemsNum.toLocaleString() } { itemsNum === 1 ? 'record' : 'records' } on this page</Box>
      ) }
      <IconButton
        hideFrom="lg"
        data-compact
        variant="scan_control"
        aria-label="More actions"
        aria-expanded={ expanded }
        aria-controls={ controlsId }
        boxSize="30px"
        ml="auto"
        onClick={ toggle }
      >
        <IconSvg name="dots" boxSize={ 4 }/>
      </IconButton>
      <Flex
        data-list-controls
        id={ controlsId }
        minW={ 0 }
        flex="1 1 auto"
        align="center"
        wrap="wrap"
        gap={ 2 }
        justify="flex-end"
        css={{
          '& > :not([data-action-bar], [data-pagination], [data-list-summary]), & [data-action-bar] > :not([data-pagination], [data-list-summary])': {
            '@media (max-width: 999px)': expanded ? { flexWrap: 'wrap' } : { display: 'none' },
          },
        }}
      >
        { actionBar }
      </Flex>
    </Flex>
  );
};

const DataListDisplay = (props: Props) => {
  const nested = React.useContext(ScanCardContext);
  const [ footer, setFooter ] = React.useState<HTMLDivElement | null>(null);
  const hasItems = Boolean(props.itemsNum);
  const showActions = props.isError ? props.showActionBarIfError : hasItems || props.hasActiveFilters || props.showActionBarIfEmpty;
  const actions = showActions && props.actionBar;
  const content = hasItems ? props.children : <ListEmpty { ...props }/>;
  const body = props.isError ? <DataFetchAlert/> : content;

  if (nested) {
    return <Box className={ props.className } minW={ 0 }>{ actions }{ body }</Box>;
  }

  return (
    <ScanCardContext.Provider value>
      <Box
        className={ props.className }
        data-list-card
        minW={ 0 }
        overflow="clip"
        { ...cardSurface }
        css={{
          '[data-scan-table-card] &': { border: 0, shadow: 'none', bg: 'transparent', borderRadius: 0 },
          '[data-scan-table-card] & > [data-list-header]:not(:has([data-action-bar]))': { display: 'none' },
          '&:has(> [data-list-body] > [data-list-page]) > [data-list-header]:not(:has([data-action-bar]))': { display: 'none' },
          '&:has(> [data-list-body] > [data-list-page]) [data-list-count]': { display: 'none' },
          '& > [data-list-body] > [data-list-page] > :is([data-header], [data-footer])': { px: 4 },
        }}
      >
        { (actions || (hasItems && !props.isError)) && (
          <ListFooterContext.Provider value={ footer }>
            <ListHeader actionBar={ actions } itemsNum={ props.itemsNum }/>
          </ListFooterContext.Provider>
        ) }
        <Box
          data-list-body
          overflowX="auto"
          maxW="100%"
          css={{
            '& [data-list-item-mobile]': { px: 4 },
            // A number of pages mount a mobile list and a table in adjacent responsive boxes.
            // Keep the table scrollable unless the page offers an explicit view switch.
            '@media (max-width: 999px)': {
              '[data-list-card]:not(:has([data-view-toggle])) &': {
                '& > div:has(table)': { display: 'block !important' },
                '&:has(> div table) > div:has([data-list-item-mobile]):not(:has(table))': { display: 'none !important' },
                // Percentage tracks and max-content sizing can make a sticky cell wider than the viewport.
                '& table': { width: '100%', minWidth: '100%', tableLayout: 'auto' },
                '& table th': { width: 'auto', whiteSpace: 'nowrap' },
                '& table td': { whiteSpace: 'nowrap' },
                '& tr > :first-child:is(th, td):not([colspan])': { maxW: '55vw', whiteSpace: 'normal', overflowWrap: 'anywhere' },
                // ActivityViews selects its child by measuring its own inline size.
                '& > div:has(> div > :is([data-activity-list], [data-activity-table]))': { minWidth: breakpoints.lg },
                '& [data-activity-table] > [role=region]': { overflow: 'visible' },
              },
            },
            '&:has(> [data-list-page])': { overflow: 'visible' },
            '& table thead': { top: '0 !important' },
            '& tr > :first-child:is(th, td):not([colspan])': { position: 'sticky', left: 0, zIndex: 1, bg: 'surface' },
          }}
        >
          { body }
        </Box>
        <Box ref={ setFooter }/>
      </Box>
    </ScanCardContext.Provider>
  );
};

export default chakra(DataListDisplay);
