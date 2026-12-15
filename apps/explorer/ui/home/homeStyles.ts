export const homeCard = {
  minW: 0,
  bg: 'bg.surface',
  borderWidth: '1px',
  borderColor: 'border.divider',
  borderRadius: '12px',
  boxShadow: 'xs',
} as const;

export const homeLabel = {
  fontSize: '12px',
  lineHeight: '16px',
  textTransform: 'uppercase',
  color: 'text.muted',
} as const;

export const homePill = {
  borderWidth: '1px',
  borderColor: 'border.divider',
  borderRadius: '6px',
  px: '7px',
  py: '2px',
  fontSize: '11.5px',
  lineHeight: '16px',
  fontWeight: 'bold',
  w: 'fit-content',
  maxW: '100%',
} as const;
