'use client';

import { Button } from '@/components/ui/primitives';
import { OFFLINE_URL, SHELL_URL } from '@/pwa/caching';

export function retryConnection(location: Pick<Location, 'pathname' | 'assign' | 'reload'>): void {
  if (location.pathname.replace(/\/$/, '') === OFFLINE_URL.replace(/\/$/, '')) {
    location.assign(SHELL_URL);
  } else {
    location.reload();
  }
}

export function RetryConnection({ children }: { children: React.ReactNode }) {
  return (
    <Button size="block" onClick={() => retryConnection(window.location)}>
      {children}
    </Button>
  );
}
