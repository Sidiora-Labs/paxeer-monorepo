import { defineSlotRecipe } from '@chakra-ui/react';

export const recipe = defineSlotRecipe({
  slots: [ 'root', 'header', 'body', 'footer', 'title', 'description' ],
  base: {
    root: {
      bg: 'surface',
      color: 'text.primary',
      borderWidth: '1px',
      borderColor: 'hairline',
      borderRadius: 'card',
      boxShadow: 'card',
      minW: 0,
    },
  },
  variants: {
    size: { md: { root: { '--card-padding': '16px' } } },
    variant: { outline: { root: { bg: 'surface', borderColor: 'hairline' } } },
  },
  defaultVariants: { size: 'md', variant: 'outline' },
});
