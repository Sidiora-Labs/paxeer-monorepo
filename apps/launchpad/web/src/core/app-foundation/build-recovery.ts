import { validCommit } from './crash-report';
import { requestDraftHandoff } from './recovery';

const minute = 60_000;
const storageKey = 'incipio:reloads';
let stale = false;
let leaving = false;
let unloading = false;
let destination: URL | undefined;

// Keep the address out of storage. Ignore fragments, since they share a document.
export function reserveReload(url: URL, now = Date.now()): boolean {
  try {
    let hash = 0;
    for (const char of url.pathname + url.search) {
      hash = Math.imul(hash, 31) + char.charCodeAt(0) | 0;
    }
    const entries = JSON.parse(sessionStorage.getItem(storageKey) ?? '{}');
    for (const key of Object.keys(entries)) {
      if (now - entries[key] >= minute) delete entries[key];
    }
    if (entries[hash] !== undefined) return false;
    entries[hash] = now;
    sessionStorage.setItem(storageKey, JSON.stringify(entries));
    return true;
  } catch {
    // Without durable loop protection keep the manual retry available.
    return false;
  }
}

function fullLoad(url: URL, replace = false, report?: Promise<unknown>) {
  if (leaving || unloading) return true;
  if (!reserveReload(url)) return false;
  leaving = true;
  // WebKit can cancel keepalive requests during document replacement.
  const flush = report && Promise.race([report, new Promise(resolve => setTimeout(resolve, 250))]);
  void Promise.all([requestDraftHandoff(), flush]).then(() => {
    if (unloading) return;
    if (replace || url.href === location.href) location.replace(url.href);
    else location.assign(url.href);
  }).catch(() => { leaving = false; });
  return true;
}

function internal(href: string) {
  const url = new URL(href, location.href);
  if (url.origin !== location.origin || url.username || url.password) return;
  if (url.pathname === location.pathname && url.search === location.search && url.hash !== location.hash) return;
  return url;
}

// Next calls this for router.push/replace, history traversals and Link transitions.
export function navigationStarted(href: string, kind: string) {
  const url = internal(href);
  if (!url) return;
  destination = url.pathname !== location.pathname ? url : undefined;
  if (stale && (destination || kind === 'traverse')) fullLoad(url, kind !== 'push');
  // A release between probes also makes Next itself switch to document navigation.
  else void requestDraftHandoff().catch(() => {});
}

export function recoverChunk(report?: Promise<unknown>) {
  stale = true;
  // A background import must not interrupt a trade or launch in progress.
  if (!destination && /^\/(create|coin|token|terminal|swap|meta-ag)(\/|$)/.test(location.pathname)) return;
  fullLoad(destination ?? new URL(location.href), false, report);
}

export function installBuildRecovery() {
  const commit = process.env.NEXT_PUBLIC_BUILD_COMMIT;
  let timer: ReturnType<typeof setTimeout>;
  let lastProbe = 0;
  const check = () => {
    clearTimeout(timer);
    if (document.visibilityState !== 'visible' || stale || !validCommit(commit)) return;
    const now = Date.now();
    if (now - lastProbe >= minute) {
      lastProbe = now;
      void fetch('/api/health', {
        cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', mode: 'same-origin',
      }).then(async response => {
        if (!response.ok) return;
        const health = await response.json();
        if (validCommit(health?.commit) && health.commit !== commit) stale = true;
      }).catch(() => {});
    }
    timer = setTimeout(check, minute - (now - lastProbe));
  };
  const click = (event: MouseEvent) => {
    if (!stale || event.defaultPrevented || event.button !== 0 ||
        event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (!(link instanceof HTMLAnchorElement) || link.hasAttribute('download') ||
        (link.target && link.target !== '_self')) return;
    const url = internal(link.href);
    if (!url || !fullLoad(url)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const complete = () => { destination = undefined; };
  // Next's document navigation can cancel in-flight scripts and trigger chunk recovery.
  const unload = () => { unloading = true; };
  const restore = () => { unloading = leaving = false; complete(); check(); };
  window.addEventListener('beforeunload', unload);
  window.addEventListener('kindle:navigation-complete', complete);
  window.addEventListener('pageshow', restore);
  document.addEventListener('visibilitychange', check);
  document.addEventListener('click', click, true);
  check();
  return () => {
    clearTimeout(timer);
    window.removeEventListener('beforeunload', unload);
    window.removeEventListener('kindle:navigation-complete', complete);
    window.removeEventListener('pageshow', restore);
    document.removeEventListener('visibilitychange', check);
    document.removeEventListener('click', click, true);
  };
}
