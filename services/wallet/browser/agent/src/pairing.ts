export interface Pairing { uri: string; origin: string }

export function pairingUri(value: string): string | undefined {
  if (value.length > 4096 || !/^wc:[a-f0-9]{64}@2\?/i.test(value)) return;
  const query = new URLSearchParams(value.slice(value.indexOf('?') + 1));
  if (!/^[a-f0-9]{64}$/i.test(query.get('symKey') ?? '') || query.get('relay-protocol') !== 'irn') return;
  if ([...query.keys()].some((key) => query.getAll(key).length !== 1)) return;
  return value;
}

export class Pairings {
  private readonly seen = new Set<string>();
  private readonly entries: Pairing[] = [];
  constructor(private readonly publish: (pairing: Pairing) => void) {}
  report(value: string, topLevelUrl: string): boolean {
    const uri = pairingUri(value);
    let origin: string;
    try { const url = new URL(topLevelUrl); if (url.protocol !== 'https:') return false; origin = url.origin; }
    catch { return false; }
    if (!uri || this.seen.has(uri)) return false;
    this.seen.add(uri);
    const pairing = { uri, origin };
    this.entries.push(pairing);
    this.publish(pairing);
    return true;
  }
  list(): Pairing[] { return this.entries.map((entry) => ({ ...entry })); }
  drain(): Pairing[] { return this.entries.splice(0); }
  clear() { this.seen.clear(); this.entries.length = 0; }
}
