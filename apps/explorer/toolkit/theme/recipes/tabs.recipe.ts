import { defineSlotRecipe } from '@chakra-ui/react';

const pillSize = {
  root: { '--tabs-height': '30px', '--tabs-content-padding': '12px' },
  trigger: { py: '1', px: '10px', textStyle: 'sm' },
};

const pill = {
  list: {
    border: 'none',
    gap: '8px',
    flexWrap: 'nowrap',
    overflowX: 'auto',
    scrollbarWidth: 'none',
    // The adaptive list measures this overflow trigger. With no trigger width it keeps all tabs inline.
    '& > [role=tab] + [data-scope=popover][data-part=trigger]': { display: 'none' },
    '&:has(> [role=tab] + [data-scope=popover][data-part=trigger])': { overflowX: 'auto !important' },
    _horizontal: { _before: { display: 'none' } },
  },
  trigger: {
    height: 'auto',
    minH: 'var(--tabs-height)',
    minW: 'auto',
    flexShrink: 0,
    whiteSpace: 'nowrap',
    fontSize: '12.5px',
    fontWeight: 'semibold',
    borderRadius: 'control',
    borderWidth: '0',
    bg: 'raised',
    color: 'text.primary',
    _hover: { color: 'accent' },
    _selected: {
      color: 'white',
      bg: 'accentFill',
      _hover: { color: 'white' },
      '& [data-tabs-count]': { color: 'inherit' },
    },
    _focusVisible: { outlineOffset: '-2px' },
  },
  indicator: { display: 'none' },
} as const;

export const recipe = defineSlotRecipe({
  slots: [ 'root', 'list', 'trigger', 'content', 'indicator' ],
  base: {
    root: {
      '--tabs-trigger-radius': 'radii.l2',
      position: 'relative',
      _horizontal: {
        display: 'block',
      },
      _vertical: {
        display: 'flex',
      },
    },
    list: {
      display: 'inline-flex',
      width: '100%',
      position: 'relative',
      isolation: 'isolate',
      '--tabs-indicator-shadow': 'shadows.xs',
      '--tabs-indicator-bg': 'colors.bg',
      minH: 'var(--tabs-height)',
      _horizontal: {
        flexDirection: 'row',
      },
      _vertical: {
        flexDirection: 'column',
      },
    },
    trigger: {
      outline: '0',
      minW: 'var(--tabs-height)',
      height: 'var(--tabs-height)',
      display: 'flex',
      alignItems: 'center',
      position: 'relative',
      cursor: 'pointer',
      gap: '2',
      _focusVisible: {
        zIndex: 1,
        outline: 'var(--chakra-border-widths-2) solid',
        outlineColor: 'focusRing',
        outlineOffset: 'var(--chakra-spacing-0\\.5)',
      },
      _disabled: {
        cursor: 'not-allowed',
        opacity: 0.5,
      },
    },
    content: {
      focusVisibleRing: 'inside',
      _horizontal: {
        width: '100%',
        pt: 'var(--tabs-content-padding)',
      },
      _vertical: {
        height: '100%',
        ps: 'var(--tabs-content-padding)',
      },
    },
    indicator: {
      width: 'var(--width)',
      height: 'var(--height)',
      borderRadius: 'var(--tabs-indicator-radius)',
      bg: 'var(--tabs-indicator-bg)',
      shadow: 'var(--tabs-indicator-shadow)',
      zIndex: -1,
    },
  },

  variants: {
    fitted: {
      'true': {
        list: {
          display: 'flex',
        },
        trigger: {
          flex: 1,
          textAlign: 'center',
          justifyContent: 'center',
        },
      },
    },

    justify: {
      start: {
        list: {
          justifyContent: 'flex-start',
        },
      },
      center: {
        list: {
          justifyContent: 'center',
        },
      },
      end: {
        list: {
          justifyContent: 'flex-end',
        },
      },
    },

    size: {
      sm: pillSize,
      md: pillSize,
      free: {},
    },
    variant: {
      solid: pill,
      secondary: pill,
      pill,
      segmented: pill,
      unstyled: {},
    },
  },

  defaultVariants: {
    size: 'md',
    variant: 'solid',
  },
});
