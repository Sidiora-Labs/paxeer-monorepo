import type SignClient from '@walletconnect/sign-client';
import { Pool } from 'pg';
import { ConnectStore } from '../db/store.js';
import type { RelaySession } from './index.js';

type ClientOptions = NonNullable<Parameters<typeof SignClient.init>[0]>;
type RelayStorage = NonNullable<ClientOptions['storage']>;

export function sameScope(left: RelaySession, right: RelaySession): boolean {
  const equal = (a: string[], b: string[]) => a.length === b.length && a.every(value => b.includes(value));
  return equal(left.accounts.map(value => value.toLowerCase()), right.accounts.map(value => value.toLowerCase()))
    && equal(left.chains, right.chains) && equal(left.methods, right.methods) && equal(left.events, right.events);
}

export class SessionSync {
  readonly store: ConnectStore;
  readonly storage: RelayStorage;

  constructor(databaseUrl: string, now: () => Date) {
    this.store = new ConnectStore(new Pool({ connectionString: databaseUrl }), now);
    this.storage = {
      getKeys: async () => (await this.store.query<{ key: string }>('SELECT key FROM connect_relay_state')).rows.map(row => row.key),
      getEntries: async <T>() => (await this.store.query<{ key: string; value: T }>('SELECT key,value FROM connect_relay_state')).rows.map(row => [row.key, row.value] as [string, T]),
      getItem: async <T>(key: string) => (await this.store.query<{ value: T }>('SELECT value FROM connect_relay_state WHERE key=$1', [key])).rows[0]?.value,
      setItem: async <T>(key: string, value: T) => {
        await this.store.query('INSERT INTO connect_relay_state(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value', [key, JSON.stringify(value)]);
      },
      removeItem: async (key: string) => { await this.store.query('DELETE FROM connect_relay_state WHERE key=$1', [key]); },
    };
  }

  async prepare() {
    await this.store.migrate();
    await this.store.query('CREATE TABLE IF NOT EXISTS connect_relay_state (key text PRIMARY KEY, value jsonb NOT NULL)');
  }

  async reconcile(sessions: RelaySession[], disconnect: (topic: string) => Promise<void>): Promise<RelaySession[]> {
    const rows = (await this.store.query<{ owner: string; data: RelaySession; revoked_at: Date | null }>(
      'SELECT owner,data,revoked_at FROM connect_sessions')).rows;
    const remote = new Map(sessions.map(session => [session.topic, session]));
    const accepted: RelaySession[] = [];
    for (const row of rows) {
      const local = row.data;
      const session = remote.get(local.topic);
      remote.delete(local.topic);
      if (row.revoked_at || Date.parse(local.expires_at) <= this.store.now().getTime()
        || !session || Date.parse(session.expires_at) <= this.store.now().getTime() || !sameScope(local, session)) {
        if (session) await disconnect(session.topic);
        await this.store.revoke(local.topic, row.owner, 'Connection is no longer available.');
        await this.store.query("UPDATE connect_requests SET status='expired',answered_at=$2 WHERE topic=$1 AND status='pending'", [local.topic, this.store.now()]);
        continue;
      }
      const restored = { ...local, expires_at: session.expires_at };
      if (local.expires_at !== restored.expires_at) await this.store.saveSession(row.owner, restored);
      accepted.push(restored);
    }
    // A relay session alone is not evidence that the wallet approved it.
    for (const session of remote.values()) await disconnect(session.topic);
    return accepted;
  }

  async close() { await this.store.close(); }
}
