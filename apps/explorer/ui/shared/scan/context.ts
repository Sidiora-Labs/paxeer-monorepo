import React from 'react';

export const ScanCardContext = React.createContext(false);

// Legacy lists receive their pager inside an opaque actionBar element.
export const ListFooterContext = React.createContext<HTMLDivElement | null>(null);

export const cardSurface = {
  bg: 'surface',
  borderWidth: '1px',
  borderColor: 'hairline',
  borderRadius: 'card',
  boxShadow: 'card',
} as const;
