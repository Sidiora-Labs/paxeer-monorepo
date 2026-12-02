'use client';

/**
 * Whether a setting stands away from its default: the Settings glyph of the accounts header
 * carries a dot while it does. Read again when a settings page announces a change and when
 * the accounts frame becomes the top frame again.
 */
import { useEffect, useState } from 'react';
import { RPC_CHANGED_EVENT } from '@/lib/constants';
import { isVirtualChainId } from '@/lib/networks';
import { preferencesRepository, type AppPreferences } from '@/platform/storage/repositories';

export function settingsAwayFromDefault(preferences: AppPreferences): boolean {
  return (
    Boolean(preferences.developerMode) ||
    Boolean(preferences.customRpc) ||
    preferences.customNonce !== null ||
    preferences.feeMode !== 'auto' ||
    (preferences.activeChainId !== null && isVirtualChainId(preferences.activeChainId))
  );
}

function read(): boolean {
  try {
    return settingsAwayFromDefault(preferencesRepository.read());
  } catch {
    return false;
  }
}

export function useSettingsAwayFromDefault(refreshKey: unknown): boolean {
  const [away, setAway] = useState(read);
  useEffect(() => {
    setAway(read());
    const refresh = () => setAway(read());
    window.addEventListener(RPC_CHANGED_EVENT, refresh);
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    window.addEventListener('storage', refresh);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener(RPC_CHANGED_EVENT, refresh);
      window.removeEventListener('storage', refresh);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refreshKey]);
  return away;
}
