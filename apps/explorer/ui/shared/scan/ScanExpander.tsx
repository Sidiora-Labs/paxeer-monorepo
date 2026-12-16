import { Box, chakra, Flex, useRecipe } from '@chakra-ui/react';
import React from 'react';

import { Hint } from 'toolkit/components/Hint/Hint';
import { INLINE_CONTROL_STYLES } from 'toolkit/utils/inlineControl';

export interface ScanExpanderProps {
  label?: string;
  hint?: string;
  showText?: string;
  hideText?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
  className?: string;
}

const ScanExpander = ({
  label = 'More Details',
  hint,
  showText = '+ Click to show more',
  hideText = '- Click to show less',
  defaultOpen = false,
  children,
  className,
}: ScanExpanderProps) => {
  const [ isOpen, setIsOpen ] = React.useState(defaultOpen);
  const linkRecipe = useRecipe({ key: 'link' });

  const handleClick = React.useCallback(() => {
    setIsOpen((flag) => !flag);
  }, []);

  return (
    <Box
      className={ className }
      data-scan-expander
      data-open={ isOpen }
      bg="bg.surface"
      borderWidth="var(--chakra-border-widths-1)"
      borderStyle="solid"
      borderColor="border.divider"
      borderRadius="card"
      boxShadow="card"
      px={ 4 }
      py={ 4 }
    >
      <Flex alignItems="center" columnGap={ 2 } flexWrap="wrap">
        { hint && <Hint label={ hint } boxSize={ 4 } lineHeight="inherit" css={ INLINE_CONTROL_STYLES }/> }
        <chakra.span textStyle="sm" color="text.secondary" data-label>{ label }:</chakra.span>
        <chakra.button
          type="button"
          onClick={ handleClick }
          css={{ ...linkRecipe(), ...INLINE_CONTROL_STYLES }}
          textStyle="sm"
          aria-expanded={ isOpen }
          data-toggle
        >
          { isOpen ? hideText : showText }
        </chakra.button>
      </Flex>
      { isOpen && <Box mt={ 3 } data-content>{ children }</Box> }
    </Box>
  );
};

export default React.memo(ScanExpander);
