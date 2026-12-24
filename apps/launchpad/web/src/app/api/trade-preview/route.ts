export async function GET(request: Request) {
  const origin = process.env.WEB_PREVIEW_UPSTREAM;
  const pool = new URL(request.url).searchParams.get('pool');
  if (!origin || !pool || !/^0x[0-9a-f]{40}$/.test(pool)) return new Response(null, { status: 204 });
  let upstreamOrigin: URL;
  try {
    upstreamOrigin = new URL(origin);
    if (!['http:', 'https:'].includes(upstreamOrigin.protocol) || upstreamOrigin.username || upstreamOrigin.password || !upstreamOrigin.hostname) throw new Error('invalid upstream');
  } catch {
    return new Response(null, { status: 503 });
  }
  const url = new URL('/internal/trade-preview', upstreamOrigin);
  url.searchParams.set('pool', pool);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5 * 60 * 1000);
  const abort = () => controller.abort();
  request.signal.addEventListener('abort', abort, { once: true });
  let handedOff = false;
  try {
    const upstream = await fetch(url, { signal: controller.signal, cache: 'no-store', redirect: 'error' });
    if (!upstream.ok || !upstream.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream')) {
      await upstream.body?.cancel();
      return new Response(null, { status: upstream.status === 404 ? 204 : 503 });
    }
    handedOff = true;
    return new Response(upstream.body, { headers: {
      'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no',
    } });
  } catch {
    return new Response(null, { status: 503 });
  } finally {
    if (!handedOff) {
      clearTimeout(timeout);
      request.signal.removeEventListener('abort', abort);
    }
  }
}
