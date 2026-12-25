import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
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

describe('strict 4: hidden pages, refused snapshots, the end inside a callback, the authenticated stream', () => {
  const live = async (m: { statuses: string[] }) => until(() => m.statuses.at(-1) === 'live', 'live');
  const SCOPE = { applicationOrigin: 'http://127.0.0.1:3050', snapshotPath: PUBLIC_SNAPSHOT_PATH };
  let hidden = false;
  beforeEach(() => { hidden = false; const page = new EventTarget(); Object.defineProperty(page, 'hidden', { get: () => hidden }); Object.defineProperty(page, 'visibilityState', { get: () => hidden ? 'hidden' : 'visible' }); vi.stubGlobal('document', page); });
  afterEach(() => { vi.unstubAllGlobals(); });
  const show = (h: boolean) => { hidden = h; document.dispatchEvent(new Event('visibilitychange')); };
  it('n1 hidden during a move, then visible: both close, all come back live with the newest state, and a later drop during a move is told', async () => {
    const c = client(), a = member(c, coin); await live(a); delay = { snapshot: 60, ack: 40, checkpoint: 40 };
    const b = member(c, [T('stats', other(1))]); await wait(80); show(true); await until(() => open === 0, 'both closed'); await wait(100); expect(open).toBe(0);
    publish(T('trades')); delay = { snapshot: 5, ack: 5, checkpoint: 5 }; a.statuses.length = 0; b.statuses.length = 0; show(false);
    await until(() => a.statuses.at(-1) === 'live' && b.statuses.at(-1) === 'live' && open === 1, 'back'); expect(a.seq.get(T('trades'))).toBe(2); expect(b.seq.get(T('stats', other(1)))).toBe(1); expect(a.faults).toEqual([]);
    delay = { snapshot: 200, ack: 40, checkpoint: 40 }; const d = member(c, [T('stats', other(2))]); await wait(40); a.statuses.length = 0; clients[0]!.sock.terminate();
    await until(() => a.statuses.some(s => s !== 'live'), 'the drop is told', 1000); await until(() => a.statuses.at(-1) === 'live' && d.statuses.at(-1) === 'live', 'live again');
  });
  it('n2 loaded in the background: no socket until the page is shown, then live', async () => {
    hidden = true; const c = client(), a = member(c, coin); await wait(100); expect(opened).toBe(0); show(false); await live(a); await wait(50);
    publish(T('trades')); await until(() => a.seq.get(T('trades')) === 2, 'trade'); expect(open).toBe(1); expect(a.faults).toEqual([]);
  });
  it('n3 a visible event without hiding, in the middle of a move: ends live on one connection with the newest state', async () => {
    const c = client(), a = member(c, coin); await live(a); delay = { snapshot: 60, ack: 40, checkpoint: 40 };
    const b = member(c, [T('stats', other(1))]); await wait(80); show(false); await wait(30); publish(T('trades')); await until(() => b.statuses.at(-1) === 'live' && a.statuses.at(-1) === 'live' && open === 1, 'live'); await wait(80);
    publish(T('trades')); await until(() => a.seq.get(T('trades')) === 3, 'trade'); expect(open).toBe(1); expect(a.faults.filter(f => !f.startsWith('snapshot lost'))).toEqual([]); expect(b.faults).toEqual([]);
  });
  it('n4 a member that refuses its snapshot is told so at the move, gets no event, and holds up nobody', async () => {
    const c = client(), a = member(c, coin); await live(a); const heard: string[] = [], errors: unknown[] = [];
    held.push(subscribeMarketTopics(c, { topics: [T('trades', other(1))], onSnapshot: () => { throw new Error('refused'); }, onEvent: () => { heard.push('event'); }, onStatus: s => { heard.push(s.state); }, onError: e => { errors.push(e); } }, 'http://127.0.0.1:3050'));
    const b = member(c, [T('stats', other(2))]); await live(b); await until(() => heard.at(-1) === 'resync-required', 'told'); publish(T('trades', other(1))); publish(T('trades')); await until(() => a.seq.get(T('trades')) === 2, 'trade'); await wait(40);
    expect(heard).not.toContain('event'); expect(heard).not.toContain('live'); expect(errors.length).toBeGreaterThan(0); expect(afterLive(a)).toEqual(['live']); expect(a.faults).toEqual([]);
  });
  it('n5 everybody leaves inside the first snapshot of a move: every socket closes, nothing more is told', async () => {
    const c = client(); const a = member(c, coin), z = member(c, [T('price')]); await live(a); await live(z); let late = 0, over = false;
    held.push(subscribeMarketTopics(c, { topics: [T('trades', other(1))], onSnapshot: () => { over = true; a.release(); z.release(); for (const r of held) r(); }, onEvent: () => { late++; }, onStatus: () => { if (over) late++; } }, 'http://127.0.0.1:3050'));
    await until(() => over, 'snapshot'); const n = a.statuses.length + z.statuses.length + a.events.length + z.events.length; publish(T('trades')); await until(() => open === 0, 'closed'); await wait(200);
    expect(open).toBe(0); expect(late).toBe(0); expect(a.statuses.length + z.statuses.length + a.events.length + z.events.length).toBe(n);
  });
  it('n6 dispose inside a held trade of a move: the trades behind it reach nobody and no socket stays', async () => {
    const c = client(); const { stream, release } = acquireCanonicalDataStream(c, SCOPE, false, ''); held.push(release); let end = false, after = 0;
    const a = member(c, coin, { event: () => { if (end) after++; } }); await live(a); lag = 2000; delay = { snapshot: 40, ack: 40, checkpoint: 20 };
    const b = member(c, [T('trades'), T('stats', other(1))], { event: () => { if (!end) { end = true; stream.dispose(); } else after++; } }); await wait(25); for (let i = 0; i < 4; i++) publish(T('trades'));
    await until(() => end, 'held trade'); await wait(200); expect(after).toBe(0); expect(open).toBe(0); void b;
  });
  it('n7 the running connection drops with no move on its way: one connection comes back, no second beside it', async () => {
    const c = client(), a = member(c, coin); await live(a); maxOpen = 0; clients[0]!.sock.terminate(); await until(() => a.statuses.at(-1) !== 'live', 'told'); publish(T('trades')); await live(a); await wait(100);
    expect(maxOpen).toBeLessThanOrEqual(1); expect(open).toBe(1); expect(a.seq.get(T('trades'))).toBe(2); expect(a.faults).toEqual([]);
  });
  it('n8 authenticated: a new topic restarts the one connection, and an event with a known sequence is still handed out', async () => {
    const c = client(), plain = c.requestV2.bind(c) as (...a: unknown[]) => Promise<unknown>;
    vi.spyOn(c, 'requestV2').mockImplementation(((path: string, contract: string, options: Record<string, unknown>) => path === '/v2/stream/tickets'
      ? Promise.resolve({ data: { ticket: 'a'.repeat(64), subprotocol: 'sidiora.v2', expiresAt: new Date(Date.now() + 20000).toISOString() } }) : plain(path, contract, { ...options, authenticated: false })) as never);
    const { stream, release } = acquireCanonicalDataStream(c, { ...SCOPE, applicationOrigin: 'https://launchpad.example' }, true, 'subject-1'); held.push(release); maxOpen = 0;
    const got: string[] = [], states: string[] = []; const join = (topics: string[]) => held.push(stream.subscribe({ topics, installSnapshot: () => { got.push('snapshot'); }, onEvent: e => { got.push(e.sequence); }, onStatus: s => { if (states.at(-1) !== s.state) states.push(s.state); } }));
    join([T('trades')]); await until(() => states.at(-1) === 'live', 'live'); behind = 1; publish(T('trades')); await until(() => got.at(-1) === '2', 'two');
    const n = states.length, o = opened; join([T('trades', other(1))]); await until(() => states.slice(n).includes('live'), 'live again'); await wait(60);
    expect(opened - o).toBe(1); expect(maxOpen).toBeLessThanOrEqual(1); expect(got.slice(got.indexOf('2') + 1).filter(x => x === 'snapshot').length).toBeGreaterThanOrEqual(1); expect(got.at(-1)).toBe('2');
  });
  it('n9 a member that sends another away inside its snapshot does not cost the third its snapshot', async () => {
    const c = client(); const got: string[] = []; let second = () => {};
    const join = (name: string, act = () => {}) => { const r = subscribeMarketTopics(c, { topics: [T('trades')], onSnapshot: () => { got.push(name); act(); }, onEvent: () => { got.push(name + ' event'); } }, 'http://127.0.0.1:3050'); held.push(r); return r; };
    join('one', () => second()); second = join('two'); join('three'); await until(() => got.includes('three'), 'third snapshot', 1500); expect(got).not.toContain('two');
    await until(() => clients.some(x => x.live), 'live'); await wait(20); publish(T('trades')); await until(() => got.includes('three event'), 'event'); expect(got).not.toContain('two event');
  });
  it('n10 a member sent away inside an event of another does not get that event', async () => {
    const c = client(); const got: string[] = []; let second = () => {}; const states: string[] = [];
    const join = (name: string, act = () => {}) => { const r = subscribeMarketTopics(c, { topics: [T('trades')], onEvent: () => { got.push(name); act(); }, onStatus: s => { states.push(s.state); } }, 'http://127.0.0.1:3050'); held.push(r); return r; };
    join('one', () => second()); second = join('two'); join('three'); await until(() => states.at(-1) === 'live', 'live'); publish(T('trades')); await until(() => got.includes('three'), 'event'); expect(got).toEqual(['one', 'three']);
  });
  it('n11 a next connection that failed is replaced for a new member: nobody hears that it was closed', async () => {
    const c = client(), a = member(c, coin); await live(a); gone = T('stats', other(1)); vi.spyOn(Math, 'random').mockReturnValue(0);
    const g = member(c, [gone]); await until(() => g.statuses.at(-1) === 'stale', 'failed', 2000); const leave = g.release; gone = ''; const n = g.statuses.length;
    const b = member(c, [T('stats', other(2))]); await until(() => b.statuses.at(-1) === 'live' && g.statuses.at(-1) === 'live', 'both live', 2000); expect(b.statuses).not.toContain('closed'); expect(g.statuses.slice(n)).not.toContain('closed'); expect(afterLive(a)).toEqual(['live']); leave();
  });
  it('n12 the running connection has dropped during a move: who joins now is told of the next one, not that all is closed', async () => {
    const c = client(), a = member(c, coin); await live(a); delay = { snapshot: 150, ack: 40, checkpoint: 40 };
    const b = member(c, [T('stats', other(1))]); await wait(40); clients[0]!.sock.terminate(); await until(() => a.statuses.at(-1) !== 'live', 'told'); await wait(10);
    const d = member(c, [T('trades')]); expect(d.statuses).not.toContain('closed'); await until(() => d.statuses.at(-1) === 'live' && b.statuses.at(-1) === 'live' && open === 1, 'live'); expect(d.statuses).not.toContain('closed'); expect(d.faults).toEqual([]);
  });
  it('n13 all leave inside the first snapshot of a move and a new member joins at once: it starts afresh, one connection stays, nothing old reaches it', async () => {
    const c = client(); const { release } = acquireCanonicalDataStream(c, SCOPE, false, ''); held.push(release); const a = member(c, coin); await live(a); delay = { snapshot: 40, ack: 40, checkpoint: 20 };
    let fresh: ReturnType<typeof member> | undefined; let mine = () => {}; mine = subscribeMarketTopics(c, { topics: [T('trades', other(1))], onSnapshot: () => { if (fresh) return; a.release(); mine(); fresh = member(c, [T('trades')]); }, onEvent: () => {} }, 'http://127.0.0.1:3050'); held.push(mine);
    await wait(60); publish(T('trades')); await until(() => !!fresh && fresh.statuses.at(-1) === 'live' && open === 1, 'fresh live'); publish(T('trades')); await until(() => fresh!.seq.get(T('trades')) === 3, 'trade'); await wait(80);
    expect(fresh!.faults).toEqual([]); expect(open).toBe(1); expect(a.seq.get(T('trades')) ?? 0).toBeLessThanOrEqual(2);
  });
});
