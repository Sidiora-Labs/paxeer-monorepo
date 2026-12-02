/**
 * Classes of the command palette, in one place, from the token utilities only
 * (palette size, top offset, inset, list height, layer and scrim are tokens of their own).
 */
export const PALETTE_CLASSES = {
  layer: 'fixed inset-0 z-palette px-palette-inset',
  scrim:
    'absolute inset-0 [background:var(--palette-scrim)] [backdrop-filter:var(--palette-backdrop)]',
  panel:
    'relative mx-auto mt-palette-top flex max-h-[calc(100dvh-var(--offset-palette-top)-var(--space-palette-inset))] w-full max-w-palette flex-col overflow-hidden rounded-scale-2xl bg-pax-popover shadow-float',
  searchRow:
    'flex h-palette-row shrink-0 items-center gap-3 px-4 shadow-[inset_0_-1px_0_var(--color-border-subtle)]',
  searchIcon: 'flex size-icon-sm shrink-0 items-center justify-center text-pax-secondary',
  input:
    'h-full min-w-0 flex-1 rounded-scale-sm bg-transparent text-callout text-pax-primary outline-none placeholder:text-pax-tertiary kbd:focus-visible:shadow-focus-inset',
  /** The close button: a touch-size hit area around the small Esc chip. */
  escChip:
    'group inline-flex min-h-[var(--touch-target)] min-w-[var(--touch-target)] shrink-0 items-center justify-center outline-none',
  escChipFace:
    'inline-flex h-6 items-center rounded-scale-sm bg-pax-control px-2 text-caption2 font-medium text-pax-secondary group-hover:text-pax-primary',
  list: 'min-h-0 max-h-palette-list-max overflow-y-auto overscroll-contain p-2',
  group: 'flex flex-col pb-1 last:pb-0',
  groupLabel:
    'px-2 pb-1 pt-2 text-caption2 font-medium uppercase tracking-label text-pax-secondary',
  row: 'relative flex min-h-palette-row cursor-pointer flex-wrap items-center gap-3 rounded-scale-lg p-2 text-pax-primary',
  rowDisabled: 'cursor-default text-pax-disabled [&_[data-palette-icon]]:text-pax-disabled',
  rowHighlight: 'absolute inset-0 rounded-scale-lg bg-pax-state-focus',
  /** One fixed 18 slot: any glyph is scaled to fill it and drawn with the slot's stroke (set inline). */
  rowIcon:
    'relative flex size-icon-18 shrink-0 items-center justify-center text-pax-secondary [&>*]:size-full [&_svg]:[stroke-width:inherit]',
  rowTitle: 'relative min-w-0 flex-1 break-words text-menu font-medium',
  rowHint: 'relative shrink-0 text-caption text-pax-secondary',
  rowKeys: 'relative flex shrink-0 items-center gap-1',
  kbd: 'inline-flex h-5 min-w-5 items-center justify-center rounded-scale-sm bg-pax-control px-1 font-sans text-caption2 font-medium text-pax-secondary',
  state: 'flex flex-col items-center gap-1 px-6 py-8 text-center',
  stateTitle: 'text-subhead font-medium text-pax-primary',
  stateBody: 'max-w-copy-320 text-footnote text-pax-secondary',
  footer:
    'flex shrink-0 items-center gap-4 px-4 py-2 text-caption2 text-pax-secondary shadow-[inset_0_1px_0_var(--color-border-subtle)]',
  footerHint: 'inline-flex items-center gap-1.5',
} as const;
