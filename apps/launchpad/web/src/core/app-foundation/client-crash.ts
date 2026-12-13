import { safeReport } from './crash-report';
import { recoverChunk } from './build-recovery';
import { isChunkFailure } from './recovery';

const reported = new Set<string>();
let signedIn = false;
let chunkReport: Promise<unknown> | undefined;

export function setCrashSession(active: boolean) {
  signedIn = active;
}

export function clientCrash(reason: unknown, boundary: string) {
  if (typeof window === 'undefined') return;
  try {
    const error = reason instanceof Error ? reason : new Error(typeof reason === 'string' ? reason : 'Unknown error');
    const message = error.message || error.name;
    // Webpack reports the same failure again when its script promise rejects.
    const key = isChunkFailure(reason) ? 'ChunkLoadError' : message;
    if (reported.size < 5 && !reported.has(key)) {
      reported.add(key);
      const frames = (error.stack ?? '').split('\n').filter(line => /^\s*at |@/.test(line));
      const body = safeReport({
        route: location.pathname, commit: process.env.NEXT_PUBLIC_BUILD_COMMIT ?? 'unknown',
        name: error.name, message, frames, width: window.innerWidth, signedIn, boundary,
      });
      const sent = fetch('/api/client-crash', {
        method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
        mode: 'same-origin', credentials: 'omit', referrerPolicy: 'origin',
        keepalive: true, redirect: 'error',
      }).catch(() => {});
      if (isChunkFailure(reason)) chunkReport = sent;
    }
  } catch {
    // Reporting must never throw through the final boundary.
  }
  if (isChunkFailure(reason)) recoverChunk(chunkReport);
}

export function installCrashHandlers() {
  const error = (event: ErrorEvent) => clientCrash(event.error ?? event.message, 'error');
  const rejection = (event: PromiseRejectionEvent) => clientCrash(event.reason, 'unhandledrejection');
  const resource = (event: Event) => {
    const script = event.target;
    if (!(script instanceof HTMLScriptElement) || !script.src) return;
    const url = new URL(script.src);
    if (url.origin === location.origin && url.pathname.startsWith('/_next/static/chunks/')) {
      clientCrash(Object.assign(new Error('Loading chunk failed'), { name: 'ChunkLoadError' }), 'error');
    }
  };
  window.addEventListener('error', resource, true);
  window.addEventListener('error', error);
  window.addEventListener('unhandledrejection', rejection);
  return () => {
    window.removeEventListener('error', resource, true);
    window.removeEventListener('error', error);
    window.removeEventListener('unhandledrejection', rejection);
  };
}
