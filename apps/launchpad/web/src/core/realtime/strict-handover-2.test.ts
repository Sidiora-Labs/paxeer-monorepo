import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { createServer, type Server, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { ReconnectingStream, SdkClient, type V2StreamEvent, type V2TopicSnapshot } from '@kindle/sdk';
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
/** Per request, in turn: ms before the state is read, ms after it. */
let reads: [number, number][] = [];
let gone = '';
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
    snaps.push(topics); const mine = reads.shift(); if (mine) await wait(mine[0]);
    if (gone && topics.includes(gone)) { s.writeHead(500, { 'Content-Type': 'application/json' }); s.end('{}'); return; }
    if (failSnapshots > 0 && topics.length > 3) { failSnapshots--; await wait(delay.snapshot); s.writeHead(500, { 'Content-Type': 'application/json' }); s.end('{}'); return; }
    const body = structuredClone(wire.snapshot.body); const at = log.length;
    body.data.snapshot.topics = topics.map(t => structuredClone(current(t)));
    body.data.snapshot.generatedAt = new Date().toISOString();
    body.data.snapshot.resumeCursor = CURSOR.slice(0, -6) + String(at).padStart(6, '0');
    await wait(mine ? mine[1] : delay.snapshot);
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
beforeEach(async () => { for (const r of held.splice(0)) r(); await wait(20); for (const c of wss.clients) c.terminate(); await wait(30); log = []; state = new Map(); clients = []; opened = 0; open = 0; maxOpen = 0; snaps = []; subs = []; delay = { snapshot: 5, ack: 5, checkpoint: 5 }; failSnapshots = 0; reads = []; gone = ''; });
const client = () => { const s = origin.replace(/^http/, 'ws'); return new SdkClient({ apiOrigin: origin, identityOrigin: origin, mediaOrigin: origin, streamOrigin: s, approvedStreamOrigins: [s], production: false }); };
async function until(f: () => boolean, what: string, ms = 6000) { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('not reached: ' + what); await wait(5); } }

/** What one member holds; records every step back, repeat and gap. */
function member(c: SdkClient, topics: string[], hooks: { event?: () => void; status?: (s: string) => void } = {}) {
  const m = { seq: new Map<string, number>(), events: [] as string[], faults: [] as string[], statuses: [] as string[], snapshots: 0, foreign: 0, partial: 0, firstSeq: new Map<string, number>(), release: () => {} };
  const take = (topic: string, sequence: string, how: string) => {
    const n = Number(sequence), last = m.seq.get(topic);
    if (!topics.includes(topic)) m.foreign++;
    if (how === 'event' && !m.firstSeq.has(topic)) m.faults.push(`event before snapshot ${topic.split('.')[1]} ${n}`);
    if (how === 'snapshot' && !m.firstSeq.has(topic)) m.firstSeq.set(topic, n);
    if (last !== undefined && (how === 'event' ? n <= last : n < last)) m.faults.push(`${how} ${topic.split('.')[1]} ${last}->${n}`);
    if (last !== undefined && topic.startsWith('market.trades.') && n > last + 1) m.faults.push(`${how} lost trade ${last}->${n}`);
    m.seq.set(topic, Math.max(n, last ?? 0));
  };
  m.release = subscribeMarketTopics(c, { topics,
    onSnapshot: (s: V2TopicSnapshot) => { m.snapshots++; if (s.topics.length !== topics.length) m.partial++; for (const t of s.topics) take(t.topic, t.sequence, 'snapshot'); },
    onEvent: (e: V2StreamEvent) => { m.events.push(e.topic + ':' + e.sequence); take(e.topic, e.sequence, 'event'); hooks.event?.(); },
    onStatus: s => { if (m.statuses.at(-1) !== s.state) m.statuses.push(s.state); hooks.status?.(s.state); } }, 'http://127.0.0.1:3050');
  held.push(m.release);
  return m;
}
const held: (() => void)[] = [];
const afterLive = (m: { statuses: string[] }) => m.statuses.slice(m.statuses.indexOf('live'));
const coin = [T('price'), T('stats'), T('trades')];

describe('strict 2: what a member holds after a move', () => {
  const live = async (m: { statuses: string[] }) => until(() => m.statuses.at(-1) === 'live', 'live');
  it('k1 a member with one topic already running and one new gets ONE whole snapshot of both, and no event before it', async () => {
    const c = client(), a = member(c, [T('stats'), T('stats', other(2))]); await live(a); delay = { snapshot: 40, ack: 20, checkpoint: 20 };
    const b = member(c, coin); const feed = setInterval(() => publish(T('stats')), 8);
    await until(() => b.statuses.at(-1) === 'live' && open === 1, 'moved'); clearInterval(feed); await wait(60);
    expect(b.partial).toBe(0); expect(b.snapshots).toBe(1); expect(b.seq.get(T('stats'))).toBe(Number(current(T('stats')).sequence)); expect(b.faults).toEqual([]); expect(a.faults).toEqual([]);
  });
  it('k2 trades of a new topic during the move: snapshot first, then each trade once', async () => {
    const c = client(), a = member(c, coin); await live(a); delay = { snapshot: 40, ack: 40, checkpoint: 40 };
    const b = member(c, [T('trades', other(1))]); await wait(25); for (let i = 0; i < 4; i++) { publish(T('trades', other(1))); await wait(8); }
    await until(() => b.statuses.at(-1) === 'live' && b.seq.get(T('trades', other(1))) === 5, 'all'); expect(b.faults).toEqual([]); expect(b.events.length).toBe(5 - b.firstSeq.get(T('trades', other(1)))!);
  });
  it('k3 the running connection drops BEFORE the next snapshot is read: its members get what they missed without waiting for another trade', async () => {
    const c = client(), a = member(c, coin); await live(a); reads = [[80, 5]]; const b = member(c, [T('stats', other(1))]); await wait(20);
    clients.find(x => x.live)!.sock.terminate(); await wait(5); publish(T('trades')); publish(T('price')); publish(T('stats')); 
    await until(() => a.statuses.at(-1) === 'live' && b.statuses.at(-1) === 'live' && open === 1, 'live again'); await wait(60);
    expect([a.seq.get(T('trades')), a.seq.get(T('price')), a.seq.get(T('stats'))]).toEqual([2, 2, 2]); expect(a.snapshots).toBe(2); expect(maxOpen).toBeLessThanOrEqual(2);
  });
  it('k4 the running connection drops during a move: its members are told, not left on live', async () => {
    const c = client(), a = member(c, coin); await live(a); reads = [[400, 5]]; member(c, [T('stats', other(1))]); await wait(20);
    clients.find(x => x.live)!.sock.terminate(); await wait(60); expect(a.statuses.at(-1)).not.toBe('live'); await live(a);
  });
  it('k5 the drop does not call stop over and over', async () => {
    const spy = vi.spyOn(ReconnectingStream.prototype, 'stop');
    try { const c = client(), a = member(c, coin); await live(a); reads = [[60, 5]]; const b = member(c, [T('stats', other(1))]); await wait(20); spy.mockClear();
      clients.find(x => x.live)!.sock.terminate(); await until(() => b.statuses.at(-1) === 'live', 'moved'); expect(spy.mock.calls.length).toBeLessThan(10); } finally { spy.mockRestore(); }
  });
  it('k6 page start, the first snapshot slow, the next one quick: the first member has its data when it is told live', async () => {
    reads = [[5, 700], [5, 5]]; const c = client(); let had = -1; const a = member(c, coin, { status: s => { if (s === 'live' && had < 0) had = a.snapshots; } }); await wait(60);
    const b = member(c, [T('stats', other(1))]); await until(() => a.statuses.at(-1) === 'live' && b.statuses.at(-1) === 'live' && open === 1, 'live');
    expect(had).toBe(1); publish(T('trades')); await until(() => a.seq.get(T('trades')) === 2, 'trade'); expect(a.faults).toEqual([]); expect(b.faults).toEqual([]);
  });
  it('k7 a member that joins or leaves inside an event does not cost the members behind it that event', async () => {
    const c = client(); let once = false; const a = member(c, coin, { event: () => { if (once) return; once = true; member(c, [T('stats', other(1))]); a.release(); } });
    const b = member(c, coin); await until(() => a.statuses.at(-1) === 'live' && b.statuses.at(-1) === 'live', 'live'); publish(T('trades')); await until(() => once, 'event'); await wait(150);
    expect(b.seq.get(T('trades'))).toBe(2); expect(b.events.filter(e => e.startsWith(T('trades'))).length).toBe(1); expect(b.faults).toEqual([]);
  });
  it('k8 a member that leaves when it is told live does not keep the others from being told', async () => {
    const c = client(), a = member(c, coin, { status: s => { if (s === 'live') a.release(); } }), b = member(c, coin); await until(() => a.statuses.includes('live'), 'first'); await wait(40); expect(b.statuses.at(-1)).toBe('live');
  });
  it('k9 a topic that cannot start is given up with its member: the next topic is live within 2 s', async () => {
    const c = client(), a = member(c, coin); await live(a); gone = T('stats', other(1)); const b = member(c, [gone]); await wait(1200); b.release();
    const d = member(c, [T('stats', other(2))]); await until(() => d.statuses.at(-1) === 'live', 'the next topic', 2000); expect(afterLive(a)).toEqual(['live']); expect(maxOpen).toBeLessThanOrEqual(2);
  });
  it('k10 a topic left behind and dropped at a move comes back with its newest state first', async () => {
    const c = client(), a = member(c, coin), b = member(c, [T('stats', other(1))]); await live(b); b.release(); const d = member(c, [T('stats', other(2))]); await until(() => d.statuses.at(-1) === 'live' && open === 1, 'grown');
    for (let i = 0; i < 5; i++) publish(T('stats', other(1))); await wait(20); const e = member(c, [T('stats', other(1))]); await live(e); expect(e.firstSeq.get(T('stats', other(1)))).toBe(6); expect(a.faults).toEqual([]);
  });
  it('k11 a value of the old connection that waits for its frame does not overwrite a newer one after the move', async () => {
    for (let n = 0; n < 12; n++) { const c = client(), a = member(c, coin); await live(a); delay = { snapshot: 10, ack: 10, checkpoint: 10 }; const b = member(c, [T('stats', other(1))]);
      const feed = setInterval(() => { publish(T('price')); publish(T('stats')); }, 2); await until(() => b.statuses.at(-1) === 'live' && open === 1, 'moved'); await wait(40); clearInterval(feed); await wait(60);
      expect(a.faults).toEqual([]); expect(a.seq.get(T('price'))).toBe(Number(current(T('price')).sequence)); a.release(); b.release(); await until(() => open === 0, 'closed'); }
  }, 20000);
});
