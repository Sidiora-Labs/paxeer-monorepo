import { parseShellUrl, type ShellRoute } from '@/domains/shell';
import type { PaxeerNativePlugin } from './bridge';

export const PAIRING_URI_EVENT = 'paxeer:pairing-uri';
export interface PairingUriDetail {
  uri: string;
  source: 'deeplink';
}

export function appLinkRoute(input: string): ShellRoute | null {
  try {
    if (input.length > 2048 || /[\s\\\u0000-\u001f\u007f]/.test(input)) return null;
    decodeURIComponent(input);
    const url = new URL(input);
    if (
      url.origin !== 'https://paxportwallet.com' ||
      url.username ||
      url.password ||
      url.pathname !== '/wallet/' ||
      input.includes('#')
    )
      return null;
    const parsed = parseShellUrl(url);
    return parsed.ok ? parsed.value.route : null;
  } catch {
    return null;
  }
}

export async function startDeepLinks(
  plugin: PaxeerNativePlugin,
  navigate: (route: ShellRoute) => void,
  target: Window = window
): Promise<() => Promise<void>> {
  let stopped = false;
  const handle = await plugin.addListener('deepLink', ({ url }) => {
    if (stopped || typeof url !== 'string') return;
    if (/^wc:/i.test(url)) {
      if (url.length > 8192 || /[\s\u0000-\u001f\u007f]/.test(url)) return;
      target.dispatchEvent(
        new CustomEvent<PairingUriDetail>(PAIRING_URI_EVENT, {
          detail: { uri: url, source: 'deeplink' },
        })
      );
      return;
    }
    const route = appLinkRoute(url);
    if (route) navigate(route);
  });
  return async () => {
    stopped = true;
    await handle.remove();
  };
}
