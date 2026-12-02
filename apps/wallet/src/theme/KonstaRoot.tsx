'use client';

import { App } from 'konsta/react';
import type { ReactNode } from 'react';

export function KonstaRoot({ children }: { children: ReactNode }) {
  return (
    <App theme="ios" dark safeAreas className="static min-h-0" style={{ display: 'contents' }}>
      {children}
    </App>
  );
}
