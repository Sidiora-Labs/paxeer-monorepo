import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { createServer, type Server, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { SdkClient, type V2StreamEvent, type V2TopicSnapshot } from '@kindle/sdk';
import { acquireCanonicalDataStream, PUBLIC_SNAPSHOT_PATH, subscribeMarketTopics } from './data-stream';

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
/** The oldest socket receives each event this many ms late; `cut` drops the next socket after its replay, before its checkpoint. */
let lag = 0, cut = 0;
/** A snapshot is read this many events before the newest, its cursor with it. */
let behind = 0;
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
  clients.forEach((c, i) => { if (!c.live || !c.topics.includes(topic)) return; if (lag && i === 0) setTimeout(() => c.sock.send(frame(e)), lag); else c.sock.send(frame(e)); });
}
const frame = (e: Entry) => JSON.stringify({ ...e, eventId: e.topic + ':' + e.sequence, occurredAt: '2026-10-13T09:45:51.205Z', coalesced: false, sourceSequenceFirst: null, sourceSequenceLast: null });

let server: Server, wss: InstanceType<typeof WebSocketServer>, origin = '';
beforeAll(async () => {
  server = createServer((q, s) => void (async () => {
    const topics = (new URL(q.url ?? '/', 'http://x.invalid').searchParams.get('topics') ?? '').split(',');
    snaps.push(topics); const mine = reads.shift(); if (mine) await wait(mine[0]);
    if (gone && topics.includes(gone)) { s.writeHead(500, { 'Content-Type': 'application/json' }); s.end('{}'); return; }
    if (failSnapshots > 0 && topics.length > 3) { failSnapshots--; await wait(delay.snapshot); s.writeHead(500, { 'Content-Type': 'application/json' }); s.end('{}'); return; }
    const body = structuredClone(wire.snapshot.body); const at = log.length - behind, then = (t: string) => behind ? log.slice(0, at).findLast(e => e.topic === t) ?? first(t) : current(t);
    body.data.snapshot.topics = topics.map(t => structuredClone(then(t)));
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
      if (cut > 0) { cut--; await wait(10); sock.terminate(); return; }
      control('checkpoint', 'REPLAY_COMPLETE', 'replay_complete', CURSOR.slice(0, -6) + String(log.length).padStart(6, '0'));
      c.live = true;
    })());
  }));
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { for (const c of wss.clients) c.terminate(); wss.close(); await new Promise<void>(r => server.close(() => r())); });
beforeEach(async () => { for (const r of held.splice(0)) r(); await wait(20); for (const c of wss.clients) c.terminate(); await wait(30); log = []; state = new Map(); clients = []; opened = 0; open = 0; maxOpen = 0; snaps = []; subs = []; delay = { snapshot: 5, ack: 5, checkpoint: 5 }; failSnapshots = 0; reads = []; gone = ''; lag = 0; cut = 0; behind = 0; vi.restoreAllMocks(); });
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

describe('strict 3: the two connections are not in step', () => {
  const live = async (m: { statuses: string[] }) => until(() => m.statuses.at(-1) === 'live', 'live');
  const trades = (m: { events: string[] }) => m.events.filter(e => e.startsWith(T('trades') + ':')).map(e => Number(e.split(':')[1]));
  it('m1 trades the next connection brought first reach a running member one by one, none lost', async () => {
    const c = client(), a = member(c, coin); await live(a); delay = { snapshot: 40, ack: 40, checkpoint: 20 }; lag = 400;
    const b = member(c, [T('stats', other(1))]); await wait(25); for (let i = 0; i < 3; i++) publish(T('trades'));
    await until(() => b.statuses.at(-1) === 'live' && open === 1, 'moved'); await wait(60);
    expect(trades(a)).toEqual([2, 3, 4]); expect(a.faults).toEqual([]); expect(afterLive(a)).toEqual(['live']);
  });
  it('m2 the next connection dies after its replay: a running member still gets every trade from the running one', async () => {
    const c = client(), a = member(c, coin); await live(a); delay = { snapshot: 40, ack: 40, checkpoint: 20 }; lag = 250; cut = 1; vi.spyOn(Math, 'random').mockReturnValue(0.9);
    const b = member(c, [T('stats', other(1))]); await wait(25); for (let i = 0; i < 3; i++) publish(T('trades'));
    await until(() => b.statuses.at(-1) === 'live' && open === 1, 'moved'); await wait(300);
    expect(trades(a)).toEqual([2, 3, 4]); expect(a.faults).toEqual([]);
  });
  it('m3 the next connection has used up its attempts: its member is told, stays a member, and retry brings it live', async () => {
    const c = client(), a = member(c, coin); await live(a); gone = T('stats', other(1)); vi.spyOn(Math, 'random').mockReturnValue(0);
    let open3 = false; const heard: string[] = []; const rel = subscribeMarketTopics(c, { topics: [gone], onSnapshot: () => { heard.push('snapshot'); }, onEvent: e => { heard.push(e.sequence); }, onStatus: s => { open3 = s.circuitOpen; heard.push(s.state); } }, 'http://127.0.0.1:3050'); held.push(rel);
    await until(() => open3, 'told that the attempts are used up'); await wait(50); expect(a.statuses.at(-1)).toBe('live'); const topic = gone; gone = '';
    const { stream, release } = acquireCanonicalDataStream(c, { applicationOrigin: 'http://127.0.0.1:3050', snapshotPath: PUBLIC_SNAPSHOT_PATH }, false, ''); held.push(release);
    void stream.retry(); await until(() => heard.at(-1) === 'live', 'live after retry'); expect(heard).toContain('snapshot'); publish(topic); await until(() => heard.at(-1) === '2', 'event'); expect(afterLive(a)).toEqual(['live']);
  });
  it('m4 everybody left, the numbering of a topic starts again: the next member gets its events', async () => {
    const c = client(); const { release } = acquireCanonicalDataStream(c, { applicationOrigin: 'http://127.0.0.1:3050', snapshotPath: PUBLIC_SNAPSHOT_PATH }, false, ''); held.push(release);
    const a = member(c, coin); await live(a); for (let i = 0; i < 5; i++) publish(T('trades')); await until(() => a.seq.get(T('trades')) === 6, 'six'); a.release(); await until(() => open === 0, 'closed');
    log = []; state = new Map(); const b = member(c, coin); await live(b); expect(b.firstSeq.get(T('trades'))).toBe(1); publish(T('trades')); await until(() => b.seq.get(T('trades')) === 2, 'second'); expect(b.faults).toEqual([]);
  });
  it('m5 a waiting member that holds a running topic too gets every trade once although the running connection is late', async () => {
    const c = client(), a = member(c, coin); await live(a); delay = { snapshot: 40, ack: 40, checkpoint: 20 }; lag = 60;
    const b = member(c, [T('trades'), T('stats', other(1))]); const feed = setInterval(() => publish(T('trades')), 7);
    await until(() => b.statuses.at(-1) === 'live' && open === 1, 'moved'); clearInterval(feed); await wait(120);
    const last = Number(current(T('trades')).sequence); expect(a.faults).toEqual([]); expect(b.faults).toEqual([]); expect(b.partial).toBe(0); expect(a.seq.get(T('trades'))).toBe(last); expect(b.seq.get(T('trades'))).toBe(last); expect(trades(a)).toEqual(Array.from({ length: last - 1 }, (_, i) => i + 2));
  });
  it('m6 the running connection drops during a move and the new topic is given up: the others come back live', async () => {
    const c = client(), a = member(c, coin); await live(a); reads = [[400, 5]]; const b = member(c, [T('stats', other(1))]); await wait(20);
    clients.find(x => x.live)!.sock.terminate(); await wait(40); b.release();
    await until(() => a.statuses.at(-1) === 'live' && open === 1, 'live again', 3000); publish(T('trades')); await until(() => a.seq.get(T('trades')) === 2, 'trade', 1000); expect(a.faults).toEqual([]);
  });
  it('m7 members that keep joining do not hold up the first of them', async () => {
    const c = client(), a = member(c, coin); await live(a); delay = { snapshot: 40, ack: 20, checkpoint: 20 }; const start = Date.now(); let first = 0;
    const joined = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n, i) => wait(i * 40).then(() => member(c, [T('stats', other(n))], { status: s => { if (n === 1 && s === 'live' && !first) first = Date.now() - start; } })));
    const all = await Promise.all(joined); await until(() => all.every(m => m.statuses.at(-1) === 'live') && open === 1, 'all live', 3000);
    expect(first).toBeLessThan(250); expect(maxOpen).toBeLessThanOrEqual(2); expect(afterLive(a)).toEqual(['live']); expect(all.every(m => m.partial === 0 && m.faults.length === 0)).toBe(true);
  });
  it('m8 after a drop the snapshot is a little behind: the replayed trades arrive again and the member ends on the newest', async () => {
    const c = client(); let holds = 0; const states: string[] = []; const rel = subscribeMarketTopics(c, { topics: coin, onSnapshot: s => { holds = Number(s.topics.find(t => t.topic === T('trades'))!.sequence); }, onEvent: e => { if (e.topic === T('trades')) holds = Number(e.sequence); }, onStatus: s => { states.push(s.state); } }, 'http://127.0.0.1:3050'); held.push(rel);
    await until(() => states.at(-1) === 'live', 'live'); for (let i = 0; i < 3; i++) publish(T('trades')); await until(() => holds === 4, 'four'); behind = 2;
    clients.find(x => x.live)!.sock.terminate(); await until(() => states.at(-1) !== 'live', 'dropped'); await until(() => states.at(-1) === 'live', 'live again', 3000); await wait(60); expect(holds).toBe(4);
  });
});
