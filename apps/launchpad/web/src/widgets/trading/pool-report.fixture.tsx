import { createRoot } from 'react-dom/client';
import '@/app/globals.css';
import DmThread from '@/widgets/chat/dm-thread';
import PoolChat from './pool-chat';

type Frame = Record<string, unknown>;
type Mode = 'pool' | 'reported' | 'unsigned' | 'dm' | 'refuse-storage';
type Reply = 'ok' | 'refused' | 'offline' | 'limited' | 'server' | 'empty' | 'wrong-target' | 'accepted';
const first = {
  id: 'original', conversation_id: 'pool:coin', pool_address: 'coin', sender: 'peer',
  content: 'Original text', sequence: '1', revision: '1', created_at: Math.floor(Date.now() / 1000), deleted: false,
};
const reply = { ...first, id: 'answer', sequence: '2', sender: 'third', reply_to_id: first.id, content: 'Public reply' };
const own = { ...first, id: 'mine', sequence: '3', sender: 'SELF', content: 'My message' };
const removed = { ...first, id: 'removed', sequence: '4', deleted: true, content: '' };
const direct = { ...first, conversation_id: 'dm:one', pool_address: '', content: 'Direct text' };
const reports: Frame[] = [];
const sends: Frame[] = [];
const unexpected: string[] = [];
let socket: FixtureSocket;
let messages: Frame[] = [first, reply, own, removed];
let reads = 0;
let reset = false;
let result: Reply = 'ok';
let standing: string | null | undefined;
let pending: Promise<void> | undefined;
let complete: (() => void) | undefined;

class FixtureSocket {
  static OPEN = 1;
  readyState = 1;
  protocol = 'sidiora.v2';
  onmessage?: (event: { data: string }) => void;
  onclose?: (event: { code: number }) => void;
  constructor() {
    socket = this;
    queueMicrotask(() => this.receive({ type: 'session_accepted', protocol_version: 2 }));
  }
  receive(data: Frame) { this.onmessage?.({ data: JSON.stringify(data) }); }
  send(raw: string) {
    const frame: Frame = JSON.parse(raw);
    if (frame.type === 'join_pool') queueMicrotask(() => this.receive({ type: 'joined_pool', pool_address: 'coin' }));
    else if (frame.type === 'subscribe_dms') queueMicrotask(() => this.receive({ type: 'subscribed_dms' }));
    else sends.push(frame);
  }
  close() { this.readyState = 3; this.onclose?.({ code: 1006 }); }
}
Object.assign(window, { WebSocket: FixtureSocket });
window.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  switch (url.pathname) {
    case '/v2/stream/tickets':
      return Response.json({ data: { ticket: '0'.repeat(64), subprotocol: 'sidiora.v2', expiresAt: new Date(Date.now() + 20000).toISOString() } });
    case '/v2/chat/history':
      return Response.json({ messages, read_through_sequence: '10', next_cursor: String(++reads), reset_required: reset });
    case '/v2/chat/read':
      return Response.json({});
    case '/v2/safety/reports': {
      const replyMode = result;
      const body = await request.json();
      const category = standing === undefined ? body.category : standing ?? undefined;
      reports.push({
        method: request.method, path: url.pathname + url.search, body,
        json: request.headers.get('content-type')?.startsWith('application/json'),
        signedIn: request.headers.get('authorization') === 'Bearer fixture',
        credentials: request.credentials,
      });
      // Deliberately deliver late replies even if the old account was invalidated.
      const wait = pending;
      pending = undefined;
      await wait;
      if (replyMode === 'offline') throw new TypeError('Failed to fetch');
      if (replyMode === 'limited') return Response.json({ code: 'rate_limited' }, { status: 429, headers: { 'Retry-After': '60' } });
      if (replyMode === 'server') return Response.json({ code: 'unavailable' }, { status: 503 });
      if (replyMode === 'refused') return Response.json({ code: 'invalid' }, { status: 400 });
      if (replyMode === 'empty') return Response.json({});
      return Response.json({
        ID: 'case-' + body.targetId, TargetType: 'message', TargetID: replyMode === 'wrong-target' ? 'different' : body.targetId,
        PoolID: 'coin', State: 'open', Revision: 1, category,
      }, { status: replyMode === 'accepted' ? 202 : 200 });
    }
    default:
      unexpected.push(url.pathname);
      throw new Error('Unexpected fixture request');
  }
};

const root = createRoot(document.getElementById('root')!);
const fixture = {
  start(mode: Mode) {
    if (mode === 'refuse-storage') Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Storage refused', 'SecurityError'); },
    });
    if (mode === 'unsigned') window.dispatchEvent(new Event('fixture-unsigned'));
    if (mode === 'reported') messages = [{ ...first, reported_by_viewer: true }, reply, own, removed];
    if (mode === 'dm') messages = [direct];
    root.render(
      mode === 'dm' ? <DmThread conversationId="dm:one" peerAddress="peer" /> : <PoolChat poolAddress="coin" />,
    );
  },
  snapshot: () => ({ reports, sends, reads, unexpected }),
  respond(value: Reply, category?: string | null) { result = value; standing = category; },
  omitOriginal() {
    reset = true;
    messages = [reply, own, removed];
    socket.receive({ type: 'joined_pool', pool_address: 'coin' });
  },
  hold() { pending = new Promise<void>(resolve => { complete = resolve; }); },
  finish() { complete?.(); pending = undefined; },
  switchCoin() {
    messages = [{ ...first, pool_address: 'second', conversation_id: 'pool:second', content: 'Second coin history' }];
    root.render(<PoolChat poolAddress="second" />);
  },
  switchAccount() {
    messages = [first, reply, own, removed, { ...first, id: 'another', sequence: '5', content: 'Second account history' }];
    window.dispatchEvent(new Event('fixture-switch'));
  },
  live() {
    socket.receive({ ...first, type: 'pool_message', revision: '2', content: 'Updated text' });
    socket.receive({ ...first, type: 'pool_message', id: 'later', sequence: '5', content: 'Live marker' });
  },
  remove() { socket.receive({ ...first, type: 'pool_message', revision: '2', content: '', deleted: true }); },
  replay(marked: boolean, markReply = false) {
    // A stale replay can predate the POST. A fresh one can mark the same revision.
    reset = !marked;
    messages = [
      marked ? { ...first, reported_by_viewer: true } : { ...first, revision: '3', content: 'Replayed text' },
      markReply ? { ...reply, reported_by_viewer: true } : reply, own, removed, { ...first, id: 'last', sequence: '6', content: 'Replay marker' },
    ];
    socket.receive({ type: 'joined_pool', pool_address: 'coin' });
  },
};
declare global { interface Window { reportFixture: typeof fixture } }
window.reportFixture = fixture;
