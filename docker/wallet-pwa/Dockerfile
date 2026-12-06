# syntax=docker/dockerfile:1.7

FROM node:22.22.0-alpine3.22@sha256:7aa86fa052f6e4b101557ccb56717cb4311be1334381f526fe013418fe157384 AS sdk
WORKDIR /src/services/wallet
ENV NEXT_TELEMETRY_DISABLED=1 \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0

RUN corepack enable \
    && corepack prepare pnpm@10.34.9 --activate
COPY services/agent/sdk/typescript /src/services/agent/sdk/typescript
COPY services/wallet /src/services/wallet
COPY sdk/wallet /src/sdk/wallet
COPY sdk/wallet-vault /src/sdk/wallet-vault
COPY sdk/wallet-core /src/sdk/wallet-core
RUN npm --prefix /src/services/agent/sdk/typescript ci --workspaces=false --no-audit --no-fund \
    && npm --prefix /src/services/agent/sdk/typescript run build --workspaces=false
RUN pnpm install --frozen-lockfile --filter ../../sdk/wallet... \
    && pnpm --filter ../../sdk/wallet... run build
RUN pnpm --dir /src/sdk/wallet-vault install --frozen-lockfile --ignore-workspace \
    && pnpm --dir /src/sdk/wallet-vault --ignore-workspace run build \
    && pnpm --dir /src/sdk/wallet-core install --frozen-lockfile --ignore-workspace \
    && pnpm --dir /src/sdk/wallet-core --ignore-workspace run build

FROM node:22.22.0-alpine3.22@sha256:7aa86fa052f6e4b101557ccb56717cb4311be1334381f526fe013418fe157384 AS builder
WORKDIR /src/apps/wallet
ENV NEXT_TELEMETRY_DISABLED=1 \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0

RUN corepack enable \
    && corepack prepare pnpm@10.34.9 --activate
COPY --from=sdk /src /src
COPY apps/wallet/package.json apps/wallet/pnpm-lock.yaml apps/wallet/pnpm-workspace.yaml apps/wallet/.npmrc ./
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY apps/wallet ./

ARG NEXT_PUBLIC_PAXEER_WALLET_API
ARG NEXT_PUBLIC_PAXEER_CONNECT_API
ARG NEXT_PUBLIC_PAXEER_BROWSER_API
ARG NEXT_PUBLIC_PAXEER_RPC_URL
ARG NEXT_PUBLIC_PAXEER_HOSTED_URL
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_AUTH_REDIRECT_URL
ARG NEXT_PUBLIC_SIGN_IN_METHODS
ARG NEXT_PUBLIC_PAXEER_HUMAN_API
ARG NEXT_PUBLIC_PAXEER_EXPLORER_URL=https://paxscan.io
ARG NEXT_PUBLIC_EXPLORER_BASE=https://paxscan.io
ARG NEXT_PUBLIC_EXPLORER_STATUS_URL
ARG NEXT_PUBLIC_PAXEER_ATTESTOR_URL
ARG NEXT_PUBLIC_PNS_API_BASE
ARG NEXT_PUBLIC_PNS_CONTROLLER
ARG NEXT_PUBLIC_PNS_PUBLIC_RESOLVER
ARG NEXT_PUBLIC_PNS_REVERSE_REGISTRAR
ARG NEXT_PUBLIC_PNS_SHELL_DOMAIN
ARG NEXT_PUBLIC_POINTS_API_BASE
ARG NEXT_PUBLIC_MARKET_DATA_API
ARG NEXT_PUBLIC_PERPS_GATEWAY_URL
ARG NEXT_PUBLIC_PAXAI_VIEWS_URL
ARG NEXT_PUBLIC_PAXAI_MARKET_ID
ARG NEXT_PUBLIC_FX_RATES_API
ARG NEXT_PUBLIC_PAXEER_GAS_SPONSOR
ARG NEXT_PUBLIC_PAXEER_GAS_PAYMASTER
ARG NEXT_PUBLIC_PAXEER_USID_PER_PAX
ARG NEXT_PUBLIC_SID
ARG NEXT_PUBLIC_CHAIN_ID
ARG NEXT_PUBLIC_VAPID_PUBLIC_KEY
ARG NEXT_PUBLIC_MEDIA_STORAGE_ORIGIN
ARG NEXT_PUBLIC_SENTRY_DSN
ARG NEXT_PUBLIC_USDC
ARG NEXT_PUBLIC_USDT
ARG NEXT_PUBLIC_USDL
ARG NEXT_PUBLIC_WPAX9
ARG NEXT_PUBLIC_MTX
ARG NEXT_PUBLIC_PAXIE
ARG NEXT_PUBLIC_FLIP
ARG NEXT_PUBLIC_MISFITZ
ARG NEXT_PUBLIC_AGGIE
ENV NEXT_PUBLIC_PAXEER_WALLET_API=$NEXT_PUBLIC_PAXEER_WALLET_API \
    NEXT_PUBLIC_PAXEER_CONNECT_API=$NEXT_PUBLIC_PAXEER_CONNECT_API \
    NEXT_PUBLIC_PAXEER_BROWSER_API=$NEXT_PUBLIC_PAXEER_BROWSER_API \
    NEXT_PUBLIC_PAXEER_RPC_URL=$NEXT_PUBLIC_PAXEER_RPC_URL \
    NEXT_PUBLIC_PAXEER_HOSTED_URL=$NEXT_PUBLIC_PAXEER_HOSTED_URL \
    NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY \
    NEXT_PUBLIC_AUTH_REDIRECT_URL=$NEXT_PUBLIC_AUTH_REDIRECT_URL \
    NEXT_PUBLIC_SIGN_IN_METHODS=$NEXT_PUBLIC_SIGN_IN_METHODS \
    NEXT_PUBLIC_PAXEER_HUMAN_API=$NEXT_PUBLIC_PAXEER_HUMAN_API \
    NEXT_PUBLIC_PAXEER_EXPLORER_URL=$NEXT_PUBLIC_PAXEER_EXPLORER_URL \
    NEXT_PUBLIC_EXPLORER_BASE=$NEXT_PUBLIC_EXPLORER_BASE \
    NEXT_PUBLIC_EXPLORER_STATUS_URL=$NEXT_PUBLIC_EXPLORER_STATUS_URL \
    NEXT_PUBLIC_PAXEER_ATTESTOR_URL=$NEXT_PUBLIC_PAXEER_ATTESTOR_URL \
    NEXT_PUBLIC_PNS_API_BASE=$NEXT_PUBLIC_PNS_API_BASE \
    NEXT_PUBLIC_PNS_CONTROLLER=$NEXT_PUBLIC_PNS_CONTROLLER \
    NEXT_PUBLIC_PNS_PUBLIC_RESOLVER=$NEXT_PUBLIC_PNS_PUBLIC_RESOLVER \
    NEXT_PUBLIC_PNS_REVERSE_REGISTRAR=$NEXT_PUBLIC_PNS_REVERSE_REGISTRAR \
    NEXT_PUBLIC_PNS_SHELL_DOMAIN=$NEXT_PUBLIC_PNS_SHELL_DOMAIN \
    NEXT_PUBLIC_POINTS_API_BASE=$NEXT_PUBLIC_POINTS_API_BASE \
    NEXT_PUBLIC_MARKET_DATA_API=$NEXT_PUBLIC_MARKET_DATA_API \
    NEXT_PUBLIC_PERPS_GATEWAY_URL=$NEXT_PUBLIC_PERPS_GATEWAY_URL \
    NEXT_PUBLIC_PAXAI_VIEWS_URL=$NEXT_PUBLIC_PAXAI_VIEWS_URL \
    NEXT_PUBLIC_PAXAI_MARKET_ID=$NEXT_PUBLIC_PAXAI_MARKET_ID \
    NEXT_PUBLIC_FX_RATES_API=$NEXT_PUBLIC_FX_RATES_API \
    NEXT_PUBLIC_PAXEER_GAS_SPONSOR=$NEXT_PUBLIC_PAXEER_GAS_SPONSOR \
    NEXT_PUBLIC_PAXEER_GAS_PAYMASTER=$NEXT_PUBLIC_PAXEER_GAS_PAYMASTER \
    NEXT_PUBLIC_PAXEER_USID_PER_PAX=$NEXT_PUBLIC_PAXEER_USID_PER_PAX \
    NEXT_PUBLIC_SID=$NEXT_PUBLIC_SID \
    NEXT_PUBLIC_CHAIN_ID=$NEXT_PUBLIC_CHAIN_ID \
    NEXT_PUBLIC_VAPID_PUBLIC_KEY=$NEXT_PUBLIC_VAPID_PUBLIC_KEY \
    NEXT_PUBLIC_MEDIA_STORAGE_ORIGIN=$NEXT_PUBLIC_MEDIA_STORAGE_ORIGIN \
    NEXT_PUBLIC_SENTRY_DSN=$NEXT_PUBLIC_SENTRY_DSN \
    NEXT_PUBLIC_USDC=$NEXT_PUBLIC_USDC \
    NEXT_PUBLIC_USDT=$NEXT_PUBLIC_USDT \
    NEXT_PUBLIC_USDL=$NEXT_PUBLIC_USDL \
    NEXT_PUBLIC_WPAX9=$NEXT_PUBLIC_WPAX9 \
    NEXT_PUBLIC_MTX=$NEXT_PUBLIC_MTX \
    NEXT_PUBLIC_PAXIE=$NEXT_PUBLIC_PAXIE \
    NEXT_PUBLIC_FLIP=$NEXT_PUBLIC_FLIP \
    NEXT_PUBLIC_MISFITZ=$NEXT_PUBLIC_MISFITZ \
    NEXT_PUBLIC_AGGIE=$NEXT_PUBLIC_AGGIE

RUN npm run build

FROM node:22.22.0-alpine3.22@sha256:7aa86fa052f6e4b101557ccb56717cb4311be1334381f526fe013418fe157384 AS runner
WORKDIR /app

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3001 \
    BLOCKSCOUT_UPSTREAM_BASE=https://api.paxscan.io

RUN apk add --no-cache nginx tini setpriv \
    && addgroup --system --gid 1001 nodejs \
    && adduser --system --uid 1001 nextjs \
    && mkdir -p /data/paxport /tmp/nginx/client-body /tmp/nginx/proxy /tmp/nginx/fastcgi /tmp/nginx/uwsgi /tmp/nginx/scgi \
    && chown -R nextjs:nodejs /data/paxport /tmp/nginx

RUN setpriv_help="$(setpriv --help)" \
    && for option in --reuid --regid --clear-groups --no-new-privs ; do \
        printf '%s\n' "$setpriv_help" | grep -Fq -- "$option" || exit 1; \
    done

COPY --from=builder --chown=nextjs:nodejs /src/apps/wallet/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /src/apps/wallet/public ./apps/wallet/public
COPY --from=builder --chown=nextjs:nodejs /src/apps/wallet/.next/static ./apps/wallet/.next/static
COPY --chown=nextjs:nodejs apps/wallet/deployment/nginx.conf /app/nginx.conf.template
COPY --chown=nextjs:nodejs --chmod=0755 docker/wallet-pwa/start-wallet.sh /app/start-wallet.sh
COPY --chown=nextjs:nodejs --chmod=0755 apps/wallet/deployment/render-edge-trust.sh /app/render-edge-trust.sh

COPY --chown=nextjs:nodejs docker/wallet-pwa/render-nginx.cjs /app/render-nginx.cjs

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/wallet/api/health?mode=liveness').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

ENTRYPOINT ["/sbin/tini", "-g", "--"]
CMD ["/app/start-wallet.sh"]
