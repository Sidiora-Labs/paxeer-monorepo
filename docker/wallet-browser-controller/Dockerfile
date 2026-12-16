FROM node:24.11.0-bookworm-slim@sha256:76d0ed0ed93bed4f4376211e9d8fddac4d8b3fbdb54cc45955696001a3c91152 AS build
RUN npm install --global pnpm@10.34.9
WORKDIR /app
COPY services/wallet/browser/controller/package.json services/wallet/browser/controller/pnpm-lock.yaml ./
RUN pnpm install --ignore-workspace --frozen-lockfile
COPY services/wallet/browser/controller/tsconfig.json ./
COPY services/wallet/browser/controller/src ./src
RUN pnpm run build && pnpm prune --prod --ignore-scripts

FROM node:24.11.0-bookworm-slim@sha256:76d0ed0ed93bed4f4376211e9d8fddac4d8b3fbdb54cc45955696001a3c91152 AS runtime
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/dist ./dist
USER node
EXPOSE 3102
CMD ["node", "dist/index.js"]
