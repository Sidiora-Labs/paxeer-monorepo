import type { BoxProps } from '@chakra-ui/react';
import { Box } from '@chakra-ui/react';
import React from 'react';

import { INLINE_CONTROL_STYLES } from 'toolkit/utils/inlineControl';

interface Props {
  label: string;
  children: React.ReactNode;
  minTableWidth?: BoxProps['minW'];
}

const TableScrollArea = ({ label, children, minTableWidth = 'full' }: Props) => {
  const handleFocus = React.useCallback((event: React.FocusEvent<HTMLDivElement>) => {
    const region = event.currentTarget;
    if (event.target === region) return;
    const bounds = region.getBoundingClientRect();
    const target = event.target.getBoundingClientRect();
    const firstCell = event.target.closest('tr')?.firstElementChild;
    const visibleLeft = firstCell && !firstCell.contains(event.target) && getComputedStyle(firstCell).position === 'sticky' ?
      firstCell.getBoundingClientRect().right : bounds.left;
    if (target.left < visibleLeft) {
      region.scrollLeft -= visibleLeft - target.left;
    } else if (target.right > bounds.right) {
      region.scrollLeft += target.right - bounds.right;
    }
  }, []);

  return (
    <Box
      role="region"
      aria-label={ label }
      tabIndex={ 0 }
      onFocusCapture={ handleFocus }
      minW={ 0 }
      maxW="full"
      overflowX="auto"
      overscrollBehaviorX="contain"
      _focusVisible={{ outlineWidth: '2', outlineStyle: 'solid', outlineColor: 'focusRing', outlineOffset: 'calc(var(--chakra-border-widths-2) * -1)' }}
      css={{
        '& a': { ...INLINE_CONTROL_STYLES, display: 'inline-flex', alignItems: 'center' },
        '& a, & button': { _motionReduce: { transitionProperty: 'none' } },
        '& table': { minWidth: minTableWidth, width: 'full', tableLayout: 'auto' },
        '& th': { height: '46px', fontSize: '12.5px', py: 0 },
        '& td': { height: '48px', fontSize: '14.5px', py: 0, verticalAlign: 'middle' },
        '& button[aria-label=copy], & button[aria-label=copy] svg': { opacity: 1 },
        '& thead': { top: 0 },
        '& th:first-of-type, & td:first-of-type': { position: 'sticky', insetInlineStart: 0, bg: 'bg.surface', zIndex: 1 },
        '& tr:hover > td, & tr:focus-within > td': { bg: 'raised' },
      }}
    >
      { children }
    </Box>
  );
};

export default TableScrollArea;
