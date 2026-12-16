'use client';

import { useCallback } from 'react';
import { parseRouteQuery } from '@/domains/shell';
import { configuredOrigins, processPwaNetworkEnv, PwaConfigError } from '@/pwa/config';
import { useShell } from '@/widgets/shell/useShell';
import { browserAddress, handBrowserAddress } from './BrowserChrome';

export function browserConfigured(): boolean {
  try {
    return configuredOrigins(processPwaNetworkEnv()).some(
      ({ variable }) => variable === 'NEXT_PUBLIC_PAXEER_BROWSER_API'
    );
  } catch (error) {
    if (error instanceof PwaConfigError) return false;
    throw error;
  }
}

export function useOpenInBrowser(): (url: string) => boolean {
  const shell = useShell();
  return useCallback(
    (url: string) => {
      if (!browserConfigured()) return false;
      const address = browserAddress(url);
      const route = parseRouteQuery({ name: 'browser' });
      if (!address || !route.ok) return false;
      handBrowserAddress(address);
      shell.navigate(route.value);
      return true;
    },
    [shell]
  );
}
