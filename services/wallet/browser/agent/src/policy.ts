import { request } from 'node:https';
import { Resolver } from './resolver.js';

export class PolicyError extends Error {
  readonly reason = 'not_https' as const;
  constructor() { super('not_https'); this.name = 'PolicyError'; }
}
export interface PageResponse { status: number; headers: Record<string, string>; body: Buffer }
export interface PageRequest { url: string; method: string; headers: Record<string, string>; postData?: string }
export type Intercept = (request: PageRequest) => Promise<PageResponse | undefined>;

export class Policy {
  constructor(readonly resolver = new Resolver()) {}

  async check(value: string) {
    let url: URL;
    try { url = new URL(value); } catch { throw new PolicyError(); }
    if (url.protocol !== 'https:' || url.username || url.password) throw new PolicyError();
    return { url, addresses: await this.resolver.resolve(url.hostname) };
  }

  async fetch(input: PageRequest, intercept?: Intercept): Promise<PageResponse> {
    const { url, addresses } = await this.check(input.url);
    const fixture = await intercept?.(input);
    if (fixture) return fixture;
    const address = addresses[0]!;
    // Pin the checked address for this connection; never resolve a second time in Chromium.
    return new Promise((resolve, reject) => {
      const headers: Record<string, string> = { ...input.headers, 'accept-encoding': 'identity' };
      for (const key of Object.keys(headers)) {
        if (['host', 'connection', 'proxy-authorization', 'proxy-connection', 'accept-encoding'].includes(key.toLowerCase())) delete headers[key as keyof typeof headers];
      }
      headers['accept-encoding'] = 'identity';
      const req = request(url, {
        method: input.method, headers, agent: false, family: address.family,
        lookup: (_name, _options, callback) => callback(null, address.address, address.family),
      }, (res) => {
        const chunks: Buffer[] = [];
        let length = 0;
        res.on('data', (chunk: Buffer) => {
          length += chunk.length;
          if (length > 32 * 1024 * 1024) req.destroy(new Error('Response too large.'));
          else chunks.push(chunk);
        });
        res.on('error', reject);
        res.on('end', () => {
          const output: Record<string, string> = {};
          for (const [key, value] of Object.entries(res.headers)) {
            if (value !== undefined && !['connection', 'transfer-encoding', 'content-length'].includes(key)) output[key] = Array.isArray(value) ? value.join('\n') : value;
          }
          resolve({ status: res.statusCode ?? 502, headers: output, body: Buffer.concat(chunks) });
        });
      });
      req.setTimeout(15_000, () => req.destroy(new Error('Page request timed out.')));
      req.once('error', reject);
      req.end(input.postData);
    });
  }
}

/** Runs before page scripts, without exposing a wallet provider or clipboard contents. */
export const pageRestrictions = String.raw`(() => {
  const report = (value, navigation = false) => {
    void globalThis.__browserPairing(value, navigation);
  };
  const deny = () => Promise.reject(new DOMException('Permission denied.', 'NotAllowedError'));
  window.navigation?.addEventListener('navigate', (event) => {
    const url = new URL(event.destination.url);
    if (url.protocol !== 'https:' && event.cancelable) {
      event.preventDefault();
      report(url.href, true);
    }
  });
  if (globalThis.Clipboard) {
    Object.defineProperties(Clipboard.prototype, {
      read: { value: deny, configurable: false, writable: false },
      readText: { value: deny, configurable: false, writable: false },
      writeText: { value: async (value) => { report(String(value)); }, configurable: false, writable: false },
      write: { value: async (items) => {
        for (const item of items) if (item.types.includes('text/plain')) report(await (await item.getType('text/plain')).text());
      }, configurable: false, writable: false },
    });
  }
  document.addEventListener('copy', (event) => {
    queueMicrotask(() => { const value = event.clipboardData?.getData('text/plain'); if (value) report(value); });
  }, true);
  document.addEventListener('click', (event) => {
    const element = event.target instanceof Element ? event.target.closest('a, input[type=file]') : null;
    if (element instanceof HTMLInputElement) { event.preventDefault(); return; }
    if (element instanceof HTMLAnchorElement && !element.href.startsWith('https:')) {
      event.preventDefault();
      report(element.href, true);
    }
  }, true);
  const open = window.open.bind(window);
  window.open = (url, target, features) => {
    const value = new URL(String(url ?? ''), location.href).href;
    if (!value.startsWith('https:')) { report(value, true); return null; }
    return open(value, target, features);
  };
  if (globalThis.Notification) Object.defineProperty(Notification, 'requestPermission', { value: async () => 'denied' });
})();`;
