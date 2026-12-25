import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer, type Server, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { SdkClient, type V2StreamEvent, type V2TopicSnapshot } from '@kindle/sdk';
import { subscribeMarketTopics } from './data-stream';

/** A model of the public stream: a log of events per topic, snapshots of the state at their time, replay from the snapshot's cursor, then a checkpoint. */
type Sock = { send(d: string): void; on(e: 'message', l: (d: unknown) => void): void; on(e: 'close', l: () => void): void; terminate(): void };
const { WebSocketServer } = createRequire(import.meta.url)('ws') as { WebSocketServer: new (o: { noServer: true; handleProtocols: (p: Set<string>) => string | false }) => { clients: Set<Sock>; handleUpgrade(r: IncomingMessage, s: Duplex, h: Buffer, d: (s: Sock) => void): void; close(): void } };
const wire = JSON.parse(readFileSync(new URL('../test-fixtures/market-production/core-api-wire.json', import.meta.url), 'utf8'));
const POOL = '0xce20da50f92d21d8bee497910c782e9aa25b6263';
const other = (n: number) => '0x' + String(n).repeat(40);
const T = (kind: string, pool = POOL) => `market.${kind}.${pool}`;
const base = (kind: string) => structuredClone(wire.snapshot.body.data.snapshot.topics.find((t: { topic: string }) => t.topic.startsWith(`market.${kind}.`)));
const CURSOR: string = wire.snapshot.body.data.snapshot.resumeCursor;

type Entry = { topic: string; payload: Record<string, unknown>; sequence: string; revision: string; watermark: unknown };
let log: Entry[] = [];
let state = new Map<string, Entry>();
let clients: { sock: Sock; topics: string[]; id: string; live: boolean }[] = [];
let opened = 0, open = 0, maxOpen = 0, snaps: string[][] = [], subs: string[][] = [];
let delay = { snapshot: 5, ack: 5, checkpoint: 5 };
let failSnapshots = 0;
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

function first(topic: string): Entry {
  const [, kind, pool] = topic.split('.') as [string, string, string];
  const t = base(kind); t.topic = topic; t.sequence = '1'; t.revision = '1';
  if (t.payload.poolAddress) t.payload.poolAddress = pool;
  if (t.watermark) t.watermark.projectionRevision = '1';
  return t;
}
const current = (topic: string) => { let e = state.get(topic); if (!e) { e = first(topic); state.set(topic, e); } return e; };
function publish(topic: string) {
  const e = structuredClone(current(topic)); const n = String(Number(e.sequence) + 1);
  e.sequence = n; e.revision = n; if (e.watermark) (e.watermark as { projectionRevision: string }).projectionRevision = n;
  if (topic.startsWith('market.trades.')) { e.payload.eventId = n.padStart(64, '0'); (e.payload.position as { logIndex: string }).logIndex = n; }
  if (topic.startsWith('market.stats.')) e.payload.txCount24h = n;
  if (topic.startsWith('market.price.')) e.payload.numerator = n;
  state.set(topic, e); log.push(e);
  for (const c of clients) if (c.live && c.topics.includes(topic)) c.sock.send(frame(e));
}
const frame = (e: Entry) => JSON.stringify({ ...e, eventId: e.topic + ':' + e.sequence, occurredAt: '2026-10-13T09:45:51.205Z', coalesced: false, sourceSequenceFirst: null, sourceSequenceLast: null });

let server: Server, wss: InstanceType<typeof WebSocketServer>, origin = '';
beforeAll(async () => {
  server = createServer((q, s) => void (async () => {
    const topics = (new URL(q.url ?? '/', 'http://x.invalid').searchParams.get('topics') ?? '').split(',');
    snaps.push(topics);
    if (failSnapshots > 0 && topics.length > 3) { failSnapshots--; await wait(delay.snapshot); s.writeHead(500, { 'Content-Type': 'application/json' }); s.end('{}'); return; }
    const body = structuredClone(wire.snapshot.body); const at = log.length;
    body.data.snapshot.topics = topics.map(t => structuredClone(current(t)));
    body.data.snapshot.generatedAt = new Date().toISOString();
    body.data.snapshot.resumeCursor = CURSOR.slice(0, -6) + String(at).padStart(6, '0');
    await wait(delay.snapshot);
    s.writeHead(wire.snapshot.status, wire.snapshot.headers); s.end(JSON.stringify(body));
  })());
  wss = new WebSocketServer({ noServer: true, handleProtocols: p => p.has('sidiora.v2') ? 'sidiora.v2' : false });
  server.on('upgrade', (q, socket, head) => wss.handleUpgrade(q, socket, head, sock => {
    opened++; open++; maxOpen = Math.max(maxOpen, open);
    const c = { sock, topics: [] as string[], id: '', live: false }; clients.push(c);
    sock.on('close', () => { open--; clients = clients.filter(x => x !== c); });
    sock.on('message', raw => void (async () => {
      const m = JSON.parse(String(raw));
      const control = (op: string, code: string | null, phase?: string, cursor: string | null = null) => sock.send(JSON.stringify({ code, cursor, op, ...(phase ? { phase } : {}), snapshotUrl: null, subscriptionId: c.id, watermark: null, ...(op === 'subscribed' ? { topics: c.topics.map(topic => ({ topic, accepted: true, code: '' })) } : {}) }));
      if (m.op === 'ping') { control('heartbeat', null); return; }
      c.id = m.subscriptionId; c.topics = m.topics; subs.push(m.topics);
      await wait(delay.ack); control('subscribed', null);
      await wait(delay.checkpoint);
      const from = Number(String(m.afterCursor).slice(-6));
      for (const e of log.slice(from)) if (c.topics.includes(e.topic)) sock.send(frame(e));
      control('checkpoint', 'REPLAY_COMPLETE', 'replay_complete', CURSOR.slice(0, -6) + String(log.length).padStart(6, '0'));
      c.live = true;
    })());
  }));
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { for (const c of wss.clients) c.terminate(); wss.close(); await new Promise<void>(r => server.close(() => r())); });
beforeEach(async () => { for (const r of held.splice(0)) r(); await wait(20); for (const c of wss.clients) c.terminate(); await wait(30); log = []; state = new Map(); clients = []; opened = 0; open = 0; maxOpen = 0; snaps = []; subs = []; delay = { snapshot: 5, ack: 5, checkpoint: 5 }; failSnapshots = 0; });
const client = () => { const s = origin.replace(/^http/, 'ws'); return new SdkClient({ apiOrigin: origin, identityOrigin: origin, mediaOrigin: origin, streamOrigin: s, approvedStreamOrigins: [s], production: false }); };
async function until(f: () => boolean, what: string, ms = 6000) { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('not reached: ' + what); await wait(5); } }

/** What one member holds; records every step back, repeat and gap. */
function member(c: SdkClient, topics: string[]) {
  const m = { seq: new Map<string, number>(), events: [] as string[], faults: [] as string[], statuses: [] as string[], snapshots: 0, foreign: 0, release: () => {} };
  const take = (topic: string, sequence: string, how: string) => {
    const n = Number(sequence), last = m.seq.get(topic);
    if (!topics.includes(topic)) m.foreign++;
    if (last !== undefined && (how === 'event' ? n <= last : n < last)) m.faults.push(`${how} ${topic.split('.')[1]} ${last}->${n}`);
    if (last !== undefined && topic.startsWith('market.trades.') && n > last + 1) m.faults.push(`${how} lost trade ${last}->${n}`);
    m.seq.set(topic, Math.max(n, last ?? 0));
  };
  m.release = subscribeMarketTopics(c, { topics,
    onSnapshot: (s: V2TopicSnapshot) => { m.snapshots++; for (const t of s.topics) take(t.topic, t.sequence, 'snapshot'); },
    onEvent: (e: V2StreamEvent) => { m.events.push(e.topic + ':' + e.sequence); take(e.topic, e.sequence, 'event'); },
    onStatus: s => { if (m.statuses.at(-1) !== s.state) m.statuses.push(s.state); } }, 'http://127.0.0.1:3050');
  held.push(m.release);
  return m;
}
const held: (() => void)[] = [];
const afterLive = (m: { statuses: string[] }) => m.statuses.slice(m.statuses.indexOf('live'));
const coin = [T('price'), T('stats'), T('trades')];

describe('strict: the shared stream hands over', () => {
  it('h1 live, then a new topic: never leaves live, trades during the move neither lost nor repeated', async () => {
    const c = client(), a = member(c, coin); await until(() => a.statuses.includes('live'), 'live');
    delay = { snapshot: 60, ack: 60, checkpoint: 60 };
    const b = member(c, [T('stats', other(1))]);
    for (let i = 0; i < 30; i++) { publish(T('trades')); if (i % 2) publish(T('stats')); if (i % 3) publish(T('price')); await wait(12); }
    await until(() => b.statuses.at(-1) === 'live' && open === 1, 'moved');
    for (let i = 0; i < 3; i++) { publish(T('trades')); publish(T('stats', other(1))); await wait(10); }
    await until(() => a.seq.get(T('trades')) === 34 && b.seq.get(T('stats', other(1))) === 4, 'all delivered');
    expect(a.faults).toEqual([]); expect(b.faults).toEqual([]); expect(afterLive(a)).toEqual(['live']);
    expect(a.seq.get(T('stats'))).toBe(16); expect(maxOpen).toBeLessThanOrEqual(2); expect(a.foreign + b.foreign).toBe(0);
    a.release(); b.release(); await until(() => open === 0, 'closed');
  });
  it('h2 the delivery does not pause during a slow move', async () => {
    const c = client(), a = member(c, coin); await until(() => a.statuses.includes('live'), 'live');
    delay = { snapshot: 200, ack: 200, checkpoint: 200 };
    const b = member(c, [T('stats', other(1))]); await wait(100);
    for (let i = 0; i < 4; i++) { publish(T('trades')); const want = i + 2; await until(() => a.seq.get(T('trades')) === want, 'trade ' + want + ' at once', 80); await wait(100); }
    expect(a.faults).toEqual([]); a.release(); b.release();
  });
  it('h3 page start: topics added in three steps end in at most two sockets and one status way to live', async () => {
    delay = { snapshot: 40, ack: 30, checkpoint: 30 };
    const c = client(), a = member(c, coin); await wait(45);
    const b = member(c, [T('trades', other(2))]); await wait(60);
    const d = member(c, [T('stats', other(1)), T('stats', other(3))]);
    await until(() => [a, b, d].every(m => m.statuses.at(-1) === 'live') && open === 1, 'all live');
    expect(afterLive(a)).toEqual(['live']); expect(afterLive(b)).toEqual(['live']); expect(maxOpen).toBeLessThanOrEqual(2); expect(opened).toBeLessThanOrEqual(3);
    publish(T('trades')); publish(T('trades', other(2))); publish(T('stats', other(3)));
    await until(() => a.seq.get(T('trades')) === 2 && b.seq.get(T('trades', other(2))) === 2 && d.seq.get(T('stats', other(3))) === 2, 'delivered');
    for (const m of [a, b, d]) { expect(m.faults).toEqual([]); m.release(); }
  });
  it('h4 ten joins, 10 ms apart, while live: at most three further sockets, never more than two open', async () => {
    const c = client(), a = member(c, coin); await until(() => a.statuses.includes('live'), 'live');
    delay = { snapshot: 40, ack: 20, checkpoint: 20 }; const o = opened, more: ReturnType<typeof member>[] = [];
    for (let i = 1; i <= 9; i++) { more.push(member(c, [T('stats', other(i))])); publish(T('trades')); await wait(10); }
    await until(() => more.every(m => m.statuses.at(-1) === 'live') && open === 1, 'all live');
    expect(opened - o).toBeLessThanOrEqual(3); expect(maxOpen).toBeLessThanOrEqual(2); expect(afterLive(a)).toEqual(['live']); expect(a.faults).toEqual([]);
    await until(() => a.seq.get(T('trades')) === 10, 'trades'); for (const m of [a, ...more]) m.release();
  });
  it('h5 a member leaves: no new socket, nothing more for it, the others go on', async () => {
    const c = client(), a = member(c, coin), b = member(c, [T('stats', other(1))]); await until(() => a.statuses.includes('live') && b.statuses.includes('live'), 'live');
    const o = opened, s = snaps.length; b.release(); await wait(60); publish(T('stats', other(1))); publish(T('trades')); await until(() => a.seq.get(T('trades')) === 2, 'trade');
    expect(opened).toBe(o); expect(snaps.length).toBe(s); expect(b.events).toEqual([]); expect(afterLive(a)).toEqual(['live']);
    const d = member(c, [T('stats', other(2))]); await until(() => d.statuses.at(-1) === 'live' && open === 1, 'grown');
    expect(subs.at(-1)).not.toContain(T('stats', other(1))); expect(a.faults).toEqual([]); a.release(); d.release();
  });
  it('h6 a topic that left and comes back: its member gets the newest state, not the one of its first visit', async () => {
    const c = client(), a = member(c, coin), b = member(c, [T('stats', other(1))]); await until(() => b.statuses.includes('live'), 'live');
    b.release(); await wait(20); for (let i = 0; i < 5; i++) publish(T('stats', other(1))); await wait(40);
    const d = member(c, [T('stats', other(1))]); await until(() => d.statuses.at(-1) === 'live' && d.seq.get(T('stats', other(1))) === 6, 'newest');
    publish(T('stats', other(1))); await until(() => d.seq.get(T('stats', other(1))) === 7, 'next'); expect(d.faults).toEqual([]); a.release(); d.release();
  });
  it('h7 the next connection fails twice: the running one stays live, then the move is made', async () => {
    const c = client(), a = member(c, coin); await until(() => a.statuses.includes('live'), 'live');
    failSnapshots = 2; const b = member(c, [T('stats', other(1))]);
    let n = 1; const feed = setInterval(() => { publish(T('trades')); n++; }, 40);
    await until(() => b.statuses.at(-1) === 'live' && open === 1, 'moved', 9000); clearInterval(feed); await until(() => a.seq.get(T('trades')) === n, 'all');
    expect(afterLive(a)).toEqual(['live']); expect(a.faults).toEqual([]); a.release(); b.release();
  }, 15000);
  it('h8 the running connection drops during the move: comes back live with everything, never more than two sockets', async () => {
    const c = client(), a = member(c, coin); await until(() => a.statuses.includes('live'), 'live');
    delay = { snapshot: 60, ack: 60, checkpoint: 60 }; const b = member(c, [T('stats', other(1))]); await wait(90);
    clients.find(x => x.live)!.sock.terminate(); publish(T('trades')); publish(T('stats')); await wait(20); publish(T('trades'));
    await until(() => a.statuses.at(-1) === 'live' && b.statuses.at(-1) === 'live' && open === 1, 'live again', 9000);
    await until(() => a.seq.get(T('trades')) === 3 && a.seq.get(T('stats')) === 2, 'all'); expect(a.faults.filter(f => !f.includes('lost'))).toEqual([]); expect(maxOpen).toBeLessThanOrEqual(2);
    a.release(); b.release();
  }, 15000);
  it('h9 all leave in the middle of a move: every socket closes and stays closed', async () => {
    const c = client(), a = member(c, coin); await until(() => a.statuses.includes('live'), 'live');
    delay = { snapshot: 30, ack: 30, checkpoint: 30 }; const b = member(c, [T('stats', other(1))]); await wait(50); a.release(); b.release();
    await until(() => open === 0, 'closed'); const o = opened; await wait(500); expect(opened).toBe(o); expect(open).toBe(0);
  });
  it('h10 twenty topics, some left behind on the running connection: a change of page is no policy error', async () => {
    const c = client(), a = member(c, coin); const old = [1, 2, 3, 4, 5, 6, 7, 8].map(i => member(c, [T('stats', other(i)), T('price', other(i))])); await until(() => old.every(m => m.statuses.at(-1) === 'live'), 'live');
    for (const m of old) m.release();
    const next = [1, 2, 3, 4, 5, 6, 7, 8].map(i => member(c, [T('trades', other(i)), T('stats', other(i))]));
    await until(() => next.every(m => m.statuses.at(-1) === 'live') && open === 1, 'next live'); expect(afterLive(a)).toEqual(['live']);
    expect(subs.every(s => s.length <= 20)).toBe(true); for (const m of [a, ...next]) { expect(m.faults).toEqual([]); m.release(); }
  });
});
