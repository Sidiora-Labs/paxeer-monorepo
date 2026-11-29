'use client';

import { App } from 'konsta/react';
import type { ReactNode } from 'react';

export function KonstaRoot({ children }: { children: ReactNode }) {
  return (
    <App
      theme="ios"
      safeAreas
      className="static min-h-0"
      style={{ display: 'contents', fontFamily: 'inherit' }}
    >
      {children}
    </App>
  );
}
