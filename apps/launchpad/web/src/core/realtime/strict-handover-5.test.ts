import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { createServer, type Server, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { SdkClient, type V2StreamEvent, type V2TopicSnapshot } from '@kindle/sdk';
import { RafScheduler } from './raf-batch';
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

describe('strict 5: what a waiting member is told, the end inside the last frame, the authenticated stream told as before', () => {
  const live = async (m: { statuses: string[] }) => until(() => m.statuses.at(-1) === 'live', 'live');
  const SCOPE = { applicationOrigin: 'http://127.0.0.1:3050', snapshotPath: PUBLIC_SNAPSHOT_PATH };
  let hidden = false;
  beforeEach(() => { hidden = false; const page = new EventTarget(); Object.defineProperty(page, 'hidden', { get: () => hidden }); Object.defineProperty(page, 'visibilityState', { get: () => hidden ? 'hidden' : 'visible' }); vi.stubGlobal('document', page); });
  afterEach(() => { vi.unstubAllGlobals(); });
  const show = (h: boolean) => { hidden = h; document.dispatchEvent(new Event('visibilitychange')); };
  /** Notes how many whole snapshots a member held when it was told live; -1 for a snapshot without its topics. */
  const told = (c: SdkClient, topics: string[]) => { let snapshots = 0; const at: number[] = []; const r = subscribeMarketTopics(c, { topics, onSnapshot: s => { if (s.topics.length === topics.length) snapshots++; else at.push(-1); }, onEvent: () => {}, onStatus: s => { if (s.state === 'live') at.push(snapshots); } }, 'http://127.0.0.1:3050'); held.push(r); return at; };
  it('p1 a member whose topic is not on the connection yet is not told live before its snapshot: at the first live', async () => {
    const c = client(); delay = { snapshot: 60, ack: 20, checkpoint: 20 }; const a = member(c, coin); await wait(30); reads = [[0, 400]]; const at = told(c, [T('stats', other(1))]);
    await live(a); await until(() => at.length > 0, 'told'); await wait(500); expect(at[0]).toBeGreaterThan(0);
  });
  it('p2 the same at a move that does not bring its topic', async () => {
    const c = client(), a = member(c, coin); await live(a); delay = { snapshot: 60, ack: 20, checkpoint: 20 }; const b = member(c, [T('stats', other(1))]); await wait(30);
    const at = told(c, [T('stats', other(2))]); await live(b); await until(() => at.length > 0, 'told'); await wait(300); expect(at[0]).toBeGreaterThan(0); expect(afterLive(a)).toEqual(['live']);
  });
  it('p3 all leave inside the last frame of the running connection at a move, one joins again: it comes live on one connection with the newest state', async () => {
    const c = client(); const { release } = acquireCanonicalDataStream(c, SCOPE, false, ''); held.push(release); let fresh: ReturnType<typeof member> | undefined, armed = false;
    const a = member(c, coin, { event: () => { if (armed && !fresh) { a.release(); b.release(); fresh = member(c, [T('trades')]); } } }); await live(a);
    delay = { snapshot: 40, ack: 40, checkpoint: 20 }; const b = member(c, [T('stats', other(1))]); vi.spyOn(RafScheduler.prototype, 'schedule').mockImplementation(() => {}); await wait(30); armed = true; publish(T('price')); await until(() => !!fresh, 'left at the move', 3000);
    publish(T('trades')); await until(() => fresh!.statuses.at(-1) === 'live' && open === 1, 'fresh live', 3000); publish(T('trades')); await until(() => fresh!.seq.get(T('trades')) === 3, 'trade', 2000); expect(fresh!.faults).toEqual([]);
  });
  it('p7 inside that last frame one with another topic joins and all others leave: it comes live on one connection', async () => {
    const c = client(); let fresh: ReturnType<typeof member> | undefined, armed = false;
    const a = member(c, coin, { event: () => { if (armed && !fresh) { fresh = member(c, [T('trades', other(3))]); a.release(); b.release(); } } }); await live(a);
    delay = { snapshot: 40, ack: 40, checkpoint: 20 }; const b = member(c, [T('stats', other(1))]); vi.spyOn(RafScheduler.prototype, 'schedule').mockImplementation(() => {}); await wait(30); armed = true; publish(T('price')); await until(() => !!fresh, 'left at the move', 3000);
    publish(T('trades', other(3))); await until(() => fresh!.statuses.at(-1) === 'live' && open === 1, 'fresh live', 3000); publish(T('trades', other(3))); await until(() => fresh!.seq.get(T('trades', other(3))) === 3, 'trade', 2000); expect(fresh!.faults).toEqual([]); expect(fresh!.partial).toBe(0);
  });
  const signedIn = (c: SdkClient) => { const plain = c.requestV2.bind(c) as (...a: unknown[]) => Promise<unknown>;
    vi.spyOn(c, 'requestV2').mockImplementation(((path: string, contract: string, options: Record<string, unknown>) => path === '/v2/stream/tickets'
      ? Promise.resolve({ data: { ticket: 'a'.repeat(64), subprotocol: 'sidiora.v2', expiresAt: new Date(Date.now() + 20000).toISOString() } }) : plain(path, contract, { ...options, authenticated: false })) as never);
    const got = acquireCanonicalDataStream(c, { ...SCOPE, applicationOrigin: 'https://launchpad.example' }, true, 'subject-1'); held.push(got.release); return got.stream; };
  it('p4 authenticated: through three changes of topics every member is told what it was told before, as often', async () => {
    const c = client(), stream = signedIn(c); const heard: string[][] = []; const join = (topics: string[]) => { const mine: string[] = []; heard.push(mine); held.push(stream.subscribe({ topics, installSnapshot: () => { mine.push('snapshot'); }, onEvent: () => {}, onStatus: s => { mine.push(s.state); } })); };
    const once = ['closed', 'closed', 'loading', 'loading', 'snapshot', 'replaying', 'live'];
    for (let i = 0; i < 4; i++) { join([i ? T('trades', other(i)) : T('trades')]); await until(() => heard.at(-1)!.includes('replaying') && heard.every(h => h.at(-1) === 'live'), 'live'); await wait(30); }
    expect(heard).toEqual([['idle', ...once.slice(1), ...once, ...once, ...once], ['live', ...once, ...once, ...once], ['live', ...once, ...once], ['live', ...once]]);
  });
  it('p5 retry on a live stream reconnects it, signed in or not', async () => {
    for (const signed of [false, true]) { const c = client(); let stream; if (signed) stream = signedIn(c); else { const got = acquireCanonicalDataStream(c, SCOPE, false, ''); held.push(got.release); stream = got.stream; }
      const states: string[] = []; held.push(stream.subscribe({ topics: [T('trades')], installSnapshot: () => {}, onEvent: () => {}, onStatus: s => { states.push(s.state); } })); await until(() => states.at(-1) === 'live', 'live');
      const n = opened; void stream.retry(); await until(() => opened > n && states.at(-1) === 'live', 'opened again', 1500); }
  });
  it('p6 after the end of a session the status says so, as before', async () => {
    const c = client(), stream = signedIn(c); let state = ''; held.push(stream.subscribe({ topics: [T('trades')], installSnapshot: () => {}, onEvent: () => {}, onStatus: s => { state = s.state; } })); await until(() => state === 'live', 'live');
    stream.logout(); expect(stream.status.state).toBe('closed'); expect(stream.status.authenticationRequired).toBe(true); await until(() => open === 0, 'closed');
  });
});
