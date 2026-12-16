import WebSocket, { type RawData } from 'ws';
import { agentFetch, agentHeaders, type BrowserSession, type Sessions } from './sessions.js';
import { validPairing, type PairingForwarder } from './pairing-forward.js';

const INPUT_TYPES = new Set(['pointer', 'touch', 'wheel', 'key', 'text', 'nav', 'tab', 'viewport', 'ack']);
const MAX_BUFFER = 4 * 1024 * 1024;
export function proxyStream(client: WebSocket, session: BrowserSession, sessions: Sessions, forwarder: PairingForwarder) {
  if (!session.machine || session.closeStream) { client.close(1008, 'Stream unavailable.'); return; }
  const machine = session.machine;
  const upstream = new WebSocket(machine.stream_url, { headers: agentHeaders(machine), handshakeTimeout: 10_000, maxPayload: MAX_BUFFER, perMessageDeflate: false });
  let closed = false;
  let pendingBytes = 0;
  const pending: string[] = [];
  const frames = new Set<number>();
  let pairings = Promise.resolve();
  let queuedPairings = 0;
  function close(reason: string) {
    if (closed) return;
    closed = true;
    pending.length = 0;
    if (client.readyState === WebSocket.OPEN) {
      client.send(JSON.stringify({ type: 'closed', reason }));
      client.close(1000);
    } else client.terminate();
    upstream.on('error', () => {});
    upstream.terminate();
    const timer = setTimeout(() => client.terminate(), 1000);
    timer.unref();
    void sessions.end(session.id, reason).catch(() => {});
  }
  session.closeStream = close;
  function send(socket: WebSocket, data: RawData | string, binary: boolean) {
    if (closed || socket.readyState !== WebSocket.OPEN) return;
    if (socket.bufferedAmount > MAX_BUFFER) { close('slow_consumer'); return; }
    socket.send(data, { binary }, error => { if (error) close('stream_error'); });
  }
  client.on('message', (data, binary) => {
    if (closed) return;
    if (binary || Buffer.byteLength(data.toString()) > 64 * 1024) { close('invalid_input'); return; }
    let input: Record<string, unknown>;
    try { input = JSON.parse(data.toString()); } catch { close('invalid_input'); return; }
    if (!input || !INPUT_TYPES.has(input.type as string)) { close('invalid_input'); return; }
    if (input.type === 'ack') {
      const sequence = input.sequence ?? input.seq;
      if (typeof sequence !== 'number' || !frames.delete(sequence)) return;
    } else sessions.caps.touch(session.owner);
    const text = JSON.stringify(input);
    if (upstream.readyState === WebSocket.CONNECTING) {
      pendingBytes += Buffer.byteLength(text);
      if (pendingBytes > 64 * 1024) { close('invalid_input'); return; }
      pending.push(text);
    } else send(upstream, text, false);
  });
  function forwardPairings(message: Record<string, unknown>) {
    if (message.uri !== undefined && !validPairing(message)) { close('invalid_pairing'); return; }
    if (++queuedPairings > 16) { close('pairing_limit'); return; }
    pairings = pairings.then(async () => {
      if (closed) return;
      let detected: unknown[] = [message];
      if (message.uri === undefined) {
        const response = await agentFetch(machine)(new URL('/pairings', machine.api_url), { signal: AbortSignal.timeout(5000) });
        if (!response.ok) { await response.body?.cancel(); throw new Error('Pairings unavailable.'); }
        const body = await response.json() as { pairings?: unknown };
        if (!Array.isArray(body.pairings)) throw new Error('Invalid pairings.');
        detected = body.pairings;
      }
      for (const pairing of detected) {
        if (!validPairing(pairing)) { close('invalid_pairing'); return; }
        if (closed) return;
        if (await forwarder.forward(session.id, session.owner, pairing)) {
          send(client, JSON.stringify({ type: 'pairing', origin: pairing.origin }), false);
        }
      }
    }).catch(() => { close('pairing_unavailable'); }).finally(() => { queuedPairings--; });
  }
  upstream.on('open', () => {
    // Startup detections precede the stream subscription and remain queued.
    forwardPairings({ type: 'pairing' });
    for (const input of pending.splice(0)) send(upstream, input, false);
    pendingBytes = 0;
  });
  upstream.on('message', (data, binary) => {
    if (closed) return;
    if (binary) {
      const frame = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
      if (frame.length < 6 || frame[0] !== 1) { close('invalid_frame'); return; }
      const sequence = frame.readUInt32BE(1);
      if (frames.has(sequence) || frames.size >= 2) { close('frame_window_exceeded'); return; }
      frames.add(sequence);
      send(client, frame, true);
      return;
    }
    let message: Record<string, unknown>;
    try { message = JSON.parse(data.toString()); } catch { close('invalid_state'); return; }
    if (!message || typeof message !== 'object') { close('invalid_state'); return; }
    if (message.type === 'pairing') {
      forwardPairings(message);
      return;
    }
    if (message.type === 'state') {
      if (typeof message.url !== 'string' || typeof message.origin !== 'string') { close('invalid_state'); return; }
      try {
        const url = new URL(message.url);
        // A newly activated tab reports its empty document before HTTPS navigation.
        const emptyTab = message.url === 'about:blank' && message.origin === '' && message.secure === false;
        if (!emptyTab && (url.protocol !== 'https:' || url.origin !== message.origin)) throw new Error();
      } catch { close('invalid_state'); return; }
      session.url = message.url;
      session.origin = message.origin;
      send(client, JSON.stringify({ type: 'state', url: message.url, origin: message.origin, title: message.title,
        secure: message.secure, loading: message.loading, can_back: message.can_back, can_forward: message.can_forward,
        tabs: message.tabs, active_tab: message.active_tab }), false);
    } else if (message.type === 'refused') {
      send(client, JSON.stringify({ type: 'refused', url: message.url, reason: message.reason }), false);
    } else if (message.type === 'closed') close('agent_closed');
    else close('invalid_state');
  });
  client.on('close', () => close('client_disconnected'));
  client.on('error', () => close('stream_error'));
  upstream.on('close', () => close('agent_disconnected'));
  upstream.on('error', () => close('agent_unavailable'));
  return { close };
}
