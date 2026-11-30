# hpx-registry — tiny stdlib-only Go service behind nginx. Artifacts and registry data live on the volume
# at /srv/hpx (not baked), so re-publishing is just a file copy.
FROM golang:1.25.8-alpine3.22@sha256:6b7607461f105ccaa0615b6f7932dfd5b36c5d827a0770b5578e565107cc3adb AS build
ARG SOURCE_REVISION=unknown
WORKDIR /src
COPY tools/hpx/registry/go.mod ./
COPY tools/hpx/registry/main.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X main.sourceRevision=${SOURCE_REVISION}" -o /hpx-registry .

# The landing page fonts, checksum-bound by tools/hpx/hosting/fonts.sha256 as
# tools/hpx/hosting/deploy.sh fetches them.
FROM alpine:3.22.2@sha256:4b7ce07002c69e8f3d704a9c5d6fd3053be500b7f1c69fc0d80990c2ad8dd412 AS fonts
WORKDIR /fonts
COPY tools/hpx/hosting/fonts.sha256 ./
RUN apk add --no-cache curl \
    && for font in $(awk '{print $2}' fonts.sha256); do \
        case "$font" in \
            Inter-*) font_path="rsms/inter/v4.1/docs/font-files" ;; \
            JetBrainsMono-*) font_path="JetBrains/JetBrainsMono/v2.304/fonts/webfonts" ;; \
        esac; \
        curl -fsSL --retry 5 --max-time 60 -o "$font" "https://raw.githubusercontent.com/$font_path/$font"; \
    done \
    && sha256sum -c fonts.sha256 \
    && rm fonts.sha256

FROM alpine:3.22.2@sha256:4b7ce07002c69e8f3d704a9c5d6fd3053be500b7f1c69fc0d80990c2ad8dd412
ARG SOURCE_REVISION=unknown
LABEL org.opencontainers.image.source="https://github.com/Sidiora-Labs/Paxeer-X-Network" \
      org.opencontainers.image.revision="${SOURCE_REVISION}" \
      org.opencontainers.image.title="HyperPax HPX Registry"
RUN apk add --no-cache nginx su-exec \
    && adduser -D -u 10001 hpx \
    && rm -f /etc/nginx/http.d/default.conf
COPY --from=build /hpx-registry /usr/local/bin/hpx-registry
COPY --from=fonts /fonts/ /var/www/hpx/fonts/
COPY tools/hpx/hosting/index.html /var/www/hpx/index.html
COPY tools/hpx/hosting/PaxeerLogo.png /var/www/hpx/paxeer-logo.png
COPY tools/hpx/hosting/nginx-registry.conf.template /etc/nginx/hpx-registry.conf.template
COPY --chmod=0555 docker/search-front/real-ip.sh /usr/local/bin/real-ip
COPY docker/hpx-registry/entrypoint.sh /usr/local/bin/hpx-entrypoint
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/real-ip", "/etc/nginx/hpx-real-ip.conf", "/usr/local/bin/hpx-entrypoint"]
