import { createHash } from 'node:crypto';

export interface DetectedPairing { uri: string; origin: string }
export function validPairing(value: unknown): value is DetectedPairing {
  if (!value || typeof value !== 'object') return false;
  const { uri, origin } = value as Partial<DetectedPairing>;
  if (typeof uri !== 'string' || uri.length > 4096 || typeof origin !== 'string') return false;
  const match = /^wc:[0-9a-f]{64}@2\?(.+)$/i.exec(uri);
  if (!match) return false;
  const params = new URLSearchParams(match[1]);
  if (!/^[0-9a-f]{64}$/i.test(params.get('symKey') ?? '') || params.get('relay-protocol') !== 'irn') return false;
  try { const url = new URL(origin); return url.protocol === 'https:' && url.origin === origin; }
  catch { return false; }
}

export class PairingForwarder {
  private readonly seen = new Map<string, Set<string>>();
  constructor(private readonly connectUrl: string, private readonly internalToken?: string, private readonly request = fetch) {}
  async forward(session: string, owner: string, pairing: DetectedPairing): Promise<boolean> {
    if (!this.internalToken || !validPairing(pairing)) throw new Error('Pairing forwarding is unavailable.');
    const digest = createHash('sha256').update(pairing.uri).digest('hex');
    let entries = this.seen.get(session);
    if (!entries) { entries = new Set(); this.seen.set(session, entries); }
    if (entries.has(digest)) return false;
    if (entries.size >= 256) throw new Error('Pairing limit reached.');
    entries.add(digest);
    try {
      const response = await this.request(new URL('/internal/v1/pairings', this.connectUrl), {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { authorization: `Bearer ${this.internalToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ uri: pairing.uri, origin: pairing.origin, owner, browser_session: session }),
      });
      await response.body?.cancel();
      if (!response.ok) throw new Error('Pairing forwarding failed.');
      return true;
    } catch { entries.delete(digest); throw new Error('Pairing forwarding failed.'); }
  }
  forget(session: string) { this.seen.delete(session); }
}
