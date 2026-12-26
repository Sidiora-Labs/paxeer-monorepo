// The dark fill needs a little more luminance on raised menus than on cards.
const raisedFill = 'color-mix(in srgb, {colors.accentFill} 94%, {colors.control.mark})';

export const checkedControl = {
  bg: 'accentFill',
  borderColor: 'accentFill',
  color: 'control.mark',
  '.dark :is([data-scope=popover], [data-scope=select])[data-part=content] &': {
    bg: raisedFill,
    borderColor: raisedFill,
  },
} as const;
