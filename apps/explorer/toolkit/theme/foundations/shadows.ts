import type { ThemingConfig } from '@chakra-ui/react';

import type { ExcludeUndefined } from 'types/utils';

const shadows: ExcludeUndefined<ThemingConfig['tokens']>['shadows'] = {
  autofill: { value: 'inset 0 0 0 1000px {colors.input.bg}' },
  action_bar: { value: '0 0 0 1px {colors.hairline}' },
  card: { value: '0 2px 6px rgba(12,24,48,0.04)' },
  overlay: { value: '0 6px 20px rgba(12,24,48,0.16)' },
  size: {
    xs: { value: '0 0 0 1px {colors.hairline}' },
    sm: { value: '0 0 0 1px {colors.hairline}' },
    base: { value: '0 0 0 1px {colors.hairline}' },
    md: { value: '0 0 0 1px {colors.hairline}' },
    lg: { value: '0 0 0 1px {colors.hairline}' },
    xl: { value: '0 0 0 1px {colors.hairline}' },
    '2xl': { value: '0 0 0 1px {colors.hairline}' },
  },
  'dark-lg': { value: '0 0 0 1px {colors.hairline}' },
};

export default shadows;
