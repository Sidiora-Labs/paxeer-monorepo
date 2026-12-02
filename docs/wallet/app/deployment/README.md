# Deployment

## Container image

The image is defined in [`docker/wallet-pwa/Dockerfile`](../../../../docker/wallet-pwa/Dockerfile) and is built from the repository root, because it also copies `services/agent/sdk/typescript` and `services/wallet` to build the wallet SDK:

```sh
docker build -f docker/wallet-pwa/Dockerfile \
  --build-arg NEXT_PUBLIC_PAXEER_WALLET_API=... \
  --build-arg NEXT_PUBLIC_PAXEER_RPC_URL=... \
  -t wallet-pwa .
```

The build uses Node 22.22.0 and pnpm 10.34.9. Public build arguments cover
wallet authentication, RPC and service URLs, explorer status, sponsorship,
chain and token configuration, media, push and Sentry. The complete `ARG` and
`ENV` lists are in the linked Dockerfile. Set them before the Next.js build;
public variables are included in the browser bundle.

The runtime stage runs [`docker/wallet-pwa/start-wallet.sh`](../../../../docker/wallet-pwa/start-wallet.sh) under `tini`. Started as root, it prepares the data directory, gives that directory and the two standard streams to user 1001, sets `HOME` to `/home/nextjs` and changes to that user with supplementary groups cleared and new privileges disabled. It then checks the proxy secret, renders edge trust and nginx configuration, starts the standalone Next.js server on the loopback port returned by the renderer and nginx in front of it, and exits when either process stops. nginx listens on `PORT` (3001 by default); the image health check calls `/wallet/api/health?mode=liveness` through that port.

The deployment definition mounts its volume at `/data/paxport`, with root as owner on the platform. The image prepares it at each start, so `RATE_LIMIT_STORE_PATH` and `PUSH_DATA_DIR` need no value and keep their defaults under the volume. A `RATE_LIMIT_STORE_PATH` override used to move limiter storage off the volume is no longer needed once the image prepares its directory. If the directory still cannot be written, the limiter counts in memory and writes one JSON error line per kind of fault with the event `rate_limit_store_fault`; push-store routes answer 503 with `PUSH_STORE_UNAVAILABLE`.

Run-time server variables (`BLOCKSCOUT_UPSTREAM_BASE`, S3, VAPID, push, chat, Sentry and `TRUSTED_PROXY_SECRET`) are set on the container; the full list is in the [app README](../../../../apps/wallet/README.md#configuration).

## Other descriptors

- `railway.json` builds with the same Dockerfile and restarts on failure, at most three retries.
- `nixpacks.toml` installs with `pnpm install --frozen-lockfile`, builds with `npm run build` and starts with `npm run start`.
- `ecosystem.config.cjs` runs `next start -p 5000` under pm2 from the app directory.

## After a deployment

`GET /wallet/api/health?mode=readiness` reports process, upstream and push configuration checks; `?mode=liveness` reports only that the process answers. Recovery procedures are in [operations/runbooks.md](../operations/runbooks.md).

The nginx edge redirects the exact root `/` to `/wallet/` with status 302; redirects `/auth/callback` and `/auth/callback/` to `/wallet/auth/callback/` with status 302 and the original query; keeps redirect locations as paths on every listener port; forwards `/wallet/api/health` and `/wallet/api/health/live` internally with a closing slash and the original query, returning the application response without an edge redirect; and passes every other path unchanged through the existing proxy headers. Check the rendered template with `sh apps/wallet/deployment/edge-paths.test.sh --served` from the repository root.
