import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';
import { NAMED_TYPE_SIZES, SIZE_KEYS } from '@/theme/tokens';

const TYPE_ROLE_NAMES = [
  'tab',
  'caption2',
  'caption',
  'footnote',
  'menu',
  'subhead',
  'callout',
  'body',
  'title',
  'heading',
  'price',
  'large-title',
  'amount',
  'display',
];

const mergeThemeClasses = extendTailwindMerge({
  extend: {
    classGroups: {
      'font-size': [{ text: [...TYPE_ROLE_NAMES, ...NAMED_TYPE_SIZES.map((size) => `size-${size}`)] }],
      h: [{ h: [...SIZE_KEYS] }],
      'min-h': [{ 'min-h': [...SIZE_KEYS] }],
      'max-h': [{ 'max-h': [...SIZE_KEYS] }],
      w: [{ w: [...SIZE_KEYS] }],
      'min-w': [{ 'min-w': [...SIZE_KEYS] }],
      'max-w': [{ 'max-w': [...SIZE_KEYS] }],
      size: [{ size: [...SIZE_KEYS] }],
      shadow: [{ shadow: ['card', 'menu', 'sheet', 'popover', 'float', 'focus', 'focus-inset', 'invalid'] }],
      rounded: [
        {
          rounded: ['card', 'inset', 'control', 'sheet', 'dialog', 'notice', '20', '32', 'scale-xs', 'scale-sm', 'scale-md', 'scale-lg', 'scale-xl', 'scale-2xl'],
        },
      ],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return mergeThemeClasses(clsx(inputs));
}
