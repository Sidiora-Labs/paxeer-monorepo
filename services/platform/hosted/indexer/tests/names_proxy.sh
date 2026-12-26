#!/bin/sh
set -eu

cd "$(dirname "$0")/../../../../.."
generator=docker/platform-indexer/health-config.sh
export PORT=18080
unset LAYERX_INDEXER_LISTEN
config=$(sh "$generator" names)

expect() {
	printf '%s\n' "$config" | grep -Fq "$1" || {
		echo "missing directive: $1" >&2
		exit 1
	}
}

expect 'listen [::]:18080 ipv6only=off;'
expect 'server 127.0.0.1:8095 max_conns=240;'
expect 'client_max_body_size 500k;'
expect 'proxy_pass_request_headers off;'
expect 'access_log off;'
expect 'location = /healthz'
expect 'proxy_pass http://names/readyz/names;'
expect 'location ~ ^/api/v1/'
expect 'proxy_pass http://names;'
expect 'location / { return 404; }'
expect 'return 405;'
expect 'return 204;'
expect "add_header Access-Control-Allow-Origin \$names_origin always;"
expect 'add_header Access-Control-Allow-Methods "GET, POST, OPTIONS" always;'
expect 'add_header Access-Control-Allow-Headers "content-type, x-endpoint" always;'
expect 'add_header Access-Control-Max-Age 86400 always;'

for listen in '0.0.0.0:8095' '[::]:8095' '127.0.0.1:18080' '127.0.0.1:0' '127.0.0.1:65536' '127.0.0.1:80;'; do
	if LAYERX_INDEXER_LISTEN="$listen" sh "$generator" names >/dev/null 2>&1; then
		echo "accepted invalid listener: $listen" >&2
		exit 1
	fi
done

config=$(LAYERX_INDEXER_LISTEN='[::1]:18081' sh "$generator" names)
expect 'server [::1]:18081 max_conns=240;'
if command -v nginx >/dev/null; then
	prefix=$(mktemp -d)
	printf '%s\n' "$config" >"$prefix/nginx.conf"
	nginx -t -e stderr -p "$prefix/" -c nginx.conf
fi
