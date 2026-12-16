FROM node:24.11.0-bookworm-slim@sha256:76d0ed0ed93bed4f4376211e9d8fddac4d8b3fbdb54cc45955696001a3c91152 AS build
RUN npm install --global pnpm@10.34.9
WORKDIR /app
COPY services/wallet/connect/package.json services/wallet/connect/pnpm-lock.yaml ./
RUN pnpm install --ignore-workspace --frozen-lockfile
COPY services/wallet/connect/tsconfig.json ./
COPY services/wallet/connect/src ./src
RUN pnpm run build && pnpm prune --prod --ignore-scripts

FROM node:24.11.0-bookworm-slim@sha256:76d0ed0ed93bed4f4376211e9d8fddac4d8b3fbdb54cc45955696001a3c91152 AS runtime
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/src/db/migrations ./src/db/migrations
# The service factory keeps the same configuration and shutdown hooks on the container listener.
RUN cat > /app/start.mjs <<'START'
import { readConfig } from './dist/config.js';
import { createConnectService } from './dist/server.js';
const config = readConfig();
const { app } = createConnectService({ config });
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void app.close());
try {
  await app.listen({ host: '0.0.0.0', port: config.port });
} catch {
  process.stderr.write('Connection service failed to start.\n');
  await app.close();
  process.exitCode = 1;
}
START
USER node
EXPOSE 3101
CMD ["node", "start.mjs"]
