import { defineRecipe } from '@chakra-ui/react';

import { checkedControl } from './checkedControl';

export const recipe = defineRecipe({
  className: 'chakra-checkmark',
  base: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: '0',
    borderWidth: 'var(--chakra-border-widths-2)',
    borderColor: 'transparent',
    focusVisibleRing: 'outside',
    _icon: {
      boxSize: 'full',
    },
    _readOnly: { opacity: 'control.muted' },
    _disabled: {
      opacity: 'control.muted',
    },
  },
  variants: {
    size: {
      xs: {
        boxSize: '3',
        borderRadius: 'var(--chakra-radii-indicator)',
      },
      sm: {
        boxSize: '4',
        borderRadius: 'var(--chakra-radii-indicator)',
      },
      md: {
        boxSize: '5',
        borderRadius: 'sm',
      },
    },

    variant: {
      solid: {
        borderColor: 'checkbox.control.border',
        _hover: {
          borderColor: 'checkbox.control.border.hover',
        },
        '&:is([data-state=checked], [data-state=indeterminate])': checkedControl,
      },
    },
  },

  defaultVariants: {
    variant: 'solid',
    size: 'md',
  },
});
