FROM node:24.11.0-bookworm-slim@sha256:76d0ed0ed93bed4f4376211e9d8fddac4d8b3fbdb54cc45955696001a3c91152 AS build
RUN npm install --global pnpm@10.34.9
WORKDIR /app
COPY services/wallet/browser/agent/package.json services/wallet/browser/agent/pnpm-lock.yaml ./
RUN pnpm install --ignore-workspace --frozen-lockfile
COPY services/wallet/browser/agent/tsconfig.json ./
COPY services/wallet/browser/agent/src ./src
RUN pnpm run build && pnpm prune --prod --ignore-scripts

FROM node:24.11.0-bookworm-slim@sha256:76d0ed0ed93bed4f4376211e9d8fddac4d8b3fbdb54cc45955696001a3c91152 AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium ca-certificates fonts-liberation fonts-noto-color-emoji fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/dist ./dist
# Only private machine peers reach the authenticated session API through this forwarder.
RUN cat > /app/start.mjs <<'START'
import { createServer, connect } from 'node:net';
import { pathToFileURL } from 'node:url';

export function isPrivatePeer(address) {
  return address === '::1' || /^fdaa:/i.test(address ?? '');
}

export function sessionOptions(env) {
  const agentToken = env.AGENT_TOKEN;
  if (typeof agentToken !== 'string' || !/^[a-fA-F0-9]{64}$/.test(agentToken)) {
    throw new Error('Session authentication is required.');
  }
  return {
    agentToken,
    executablePath: env.CHROMIUM_EXECUTABLE_PATH ?? '/usr/bin/chromium',
    profileRoot: '/tmp/browser-profiles',
  };
}

export function createPrivateForwarder(port) {
  const connections = new Set();
  const server = createServer({ allowHalfOpen: true }, (peer) => {
    if (!isPrivatePeer(peer.remoteAddress)) { peer.destroy(); return; }
    const upstream = connect({ host: '127.0.0.1', port, allowHalfOpen: true });
    connections.add(peer);
    connections.add(upstream);
    peer.on('error', () => upstream.destroy());
    upstream.on('error', () => peer.destroy());
    peer.once('close', () => { connections.delete(peer); upstream.destroy(); });
    upstream.once('close', () => { connections.delete(upstream); peer.destroy(); });
    peer.pipe(upstream).pipe(peer);
  });
  return { server, close: async () => {
    for (const socket of connections) socket.destroy();
    await new Promise(resolve => server.close(resolve));
  } };
}

async function main() {
  const port = Number(process.env.PORT ?? 3103);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid service port.');
  const host = process.env.HOST ?? '::';
  if (host !== '::') throw new Error('The session listener requires private IPv6 networking.');
  const { createLocalApi } = await import('./dist/local-api.js');
  const options = sessionOptions(process.env);
  // The API retains its credential; Chromium must not inherit it.
  delete process.env.AGENT_TOKEN;
  const api = createLocalApi(options);
  await new Promise((resolve, reject) => {
    api.server.once('error', reject);
    api.server.listen(0, '127.0.0.1', resolve);
  });
  const forwarder = createPrivateForwarder(api.server.address().port);
  let closing;
  const close = () => closing ??= (async () => { await forwarder.close(); await api.shutdown(); })();
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void close());
  try {
    await new Promise((resolve, reject) => {
      forwarder.server.once('error', reject);
      forwarder.server.listen({ port, host, ipv6Only: true }, resolve);
    });
  } catch (error) { await close(); throw error; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    process.stderr.write('Browser session service failed to start.\n');
    process.exitCode = 1;
  });
}
START
USER node
EXPOSE 3103
CMD ["node", "start.mjs"]
