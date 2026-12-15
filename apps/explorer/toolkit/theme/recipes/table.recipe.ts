import { defineSlotRecipe } from '@chakra-ui/react';

const gutters = { px: 2, py: 0, _first: { pl: 4 }, _last: { pr: 4 } };

const rule = { borderBottomWidth: '1px', borderColor: 'hairline' };
const numeric = '&[data-is-numeric=true], &[data-numeric]';

const rows = {
  root: { bg: 'surface', borderTopWidth: '1px', borderColor: 'hairline' },
  header: { height: '46px', '& tr': { height: '46px' } },
  columnHeader: {
    ...rule,
    height: '46px',
    fontSize: '12.5px',
    fontWeight: 'semibold',
    verticalAlign: 'middle',
    color: 'text.primary',
    bg: 'surface',
    '&[aria-sort]': { color: 'accent' },
    [numeric]: { textAlign: 'right' },
  },
  row: {
    height: '48px',
    bg: 'surface',
    _hover: { bg: 'raised' },
    _last: { '& td': { borderBottomWidth: '0' } },
  },
  cell: {
    ...rule,
    fontSize: '14.5px',
    height: '48px',
    verticalAlign: 'middle',
    [numeric]: { textAlign: 'right', textStyle: 'number', fontSize: '14.5px' },
  },
} as const;

export const recipe = defineSlotRecipe({
  slots: [ 'root', 'row', 'cell', 'columnHeader', 'caption', 'footer', 'body', 'header' ],
  base: {
    root: {
      tableLayout: 'fixed',
      fontVariant: 'normal',
      fontSize: '14.5px',
      color: 'text.primary',
      fontVariantLigatures: 'no-contextual',
      borderCollapse: 'collapse',
      width: 'full',
      textAlign: 'start',
      verticalAlign: 'top',
      overflow: 'unset',
    },
    cell: {
      textAlign: 'start',
      alignItems: 'center',
      verticalAlign: 'top',
      fontWeight: 'normal',
    },
    columnHeader: {
      fontWeight: 'normal',
      textAlign: 'start',
    },
  },

  variants: {
    variant: { line: rows, scan: rows },
    size: {
      md: {
        columnHeader: gutters,
        cell: gutters,
      },
    },
  },
  defaultVariants: { variant: 'line', size: 'md' },
});
