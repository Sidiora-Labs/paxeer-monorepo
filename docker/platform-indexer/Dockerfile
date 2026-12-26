FROM rust:1.91.1-alpine3.22 AS build
WORKDIR /src
RUN apk add --no-cache musl-dev openssl-dev openssl-libs-static pkgconfig
COPY . .
RUN cargo build --locked --release --manifest-path services/platform/Cargo.toml -p layerx-indexer
COPY docker/platform-indexer/package-abis.sh package-abis.sh
RUN sh package-abis.sh precompiles /abi

FROM alpine:3.22 AS base
RUN apk add --no-cache ca-certificates libgcc openssl && addgroup -g 4020 layerx && adduser -D -H -u 4020 -G layerx layerx && \
	mkdir -p /usr/local/share/layerx && \
	openssl x509 -in /usr/share/ca-certificates/mozilla/ISRG_Root_X1.crt -outform DER -out /usr/local/share/layerx/isrg-root-x1.der
COPY --from=build /src/services/platform/target/release/layerx-indexer /usr/local/bin/
COPY --from=build /abi /usr/local/share/layerx/precompiles

FROM base AS env-init
RUN apk add --no-cache setpriv curl jq sqlite nginx
COPY --chmod=0555 docker/common/env-files.sh /usr/local/bin/layerx-env-files
COPY docker/platform-indexer/files.tsv /etc/layerx/files.tsv
COPY --chmod=0555 services/platform/hosted/indexer/env-init.sh /usr/local/bin/indexer-env-init
COPY --chmod=0555 docker/platform-indexer/health-config.sh /usr/local/bin/indexer-health-config
COPY --chmod=0555 docker/platform-indexer/init.sh /usr/local/bin/indexer-init
COPY --chmod=0555 docker/platform-indexer/entrypoint.sh /usr/local/bin/indexer-entrypoint
ENTRYPOINT ["/usr/local/bin/indexer-entrypoint"]
CMD ["serve"]
