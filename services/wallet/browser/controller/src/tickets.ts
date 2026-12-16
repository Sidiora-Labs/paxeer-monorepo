import { createHash, randomBytes } from 'node:crypto';

export const TICKET_MS = 60_000;
export class Tickets {
  private readonly entries = new Map<string, { session: string; owner: string; expires: number }>();
  constructor(private readonly now = Date.now) {}
  issue(session: string, owner: string) {
    this.expire();
    const ticket = randomBytes(32).toString('base64url');
    this.entries.set(this.hash(ticket), { session, owner, expires: this.now() + TICKET_MS });
    return ticket;
  }
  consume(ticket: string, session: string): string | undefined {
    const key = this.hash(ticket);
    const entry = this.entries.get(key);
    if (!entry || entry.session !== session) return undefined;
    this.entries.delete(key);
    return entry.expires > this.now() ? entry.owner : undefined;
  }
  revoke(session: string) { for (const [key, entry] of this.entries) if (entry.session === session) this.entries.delete(key); }
  expire() { for (const [key, entry] of this.entries) if (entry.expires <= this.now()) this.entries.delete(key); }
  private hash(value: string) { return createHash('sha256').update(value).digest('hex'); }
}
