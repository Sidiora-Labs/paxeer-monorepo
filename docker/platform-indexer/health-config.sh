#!/bin/sh
set -eu

if [ "$#" -gt 1 ] || { [ "$#" -eq 1 ] && [ "$1" != backfill ] && [ "$1" != names ]; }; then
	echo "usage: indexer-health-config [backfill|names]" >&2
	exit 2
fi

: "${PORT:?HTTP health port is required}"

port() {
	case "$1" in
	'' | *[!0-9]* | 0*) return 1 ;;
	esac
	[ "${#1}" -le 5 ] && [ "$1" -le 65535 ]
}

port "$PORT" || { echo "indexer: invalid HTTP health port" >&2; exit 2; }

if [ "${1:-}" = names ]; then
	listen=${LAYERX_INDEXER_LISTEN:-127.0.0.1:8095}
	host=${listen%:*}
	upstream_port=${listen##*:}
	if ! port "$upstream_port" || [ "$upstream_port" = "$PORT" ]; then
		echo "indexer: invalid or conflicting names port" >&2
		exit 2
	fi
	if [ "$host" != '[::1]' ]; then
		printf '%s\n' "$host" | awk -F '[.]' '
			NR != 1 || NF != 4 || $1 != "127" { exit 1 }
			{ for (i = 2; i <= 4; i++) if ($i !~ /^(0|[1-9][0-9]*)$/ || $i > 255) exit 1 }
		' || { echo "indexer: names listener must be loopback" >&2; exit 2; }
	fi

	cat <<EOF
pid nginx.pid;
error_log stderr crit;
worker_processes 1;
events { worker_connections 1024; }
http {
	access_log off;
	client_body_temp_path client;
	proxy_temp_path proxy;
	fastcgi_temp_path fastcgi;
	uwsgi_temp_path uwsgi;
	scgi_temp_path scgi;
	# The 512 KiB API bound includes the request line and upstream headers.
	client_max_body_size 500k;
	client_header_timeout 10s;
	client_body_timeout 10s;
	proxy_connect_timeout 5s;
	proxy_read_timeout 15s;
	proxy_http_version 1.1;
	proxy_pass_request_headers off;
	proxy_hide_header Set-Cookie;
	proxy_hide_header Access-Control-Allow-Credentials;
	proxy_hide_header Access-Control-Allow-Origin;

	# One worker shares this budget across health and API requests.
	upstream names {
		server ${listen} max_conns=240;
	}
	# The read API only accepts GET. nginx drops the body for HEAD.
	map \$request_method \$upstream_method {
		HEAD GET;
		default \$request_method;
	}
	# Some methods are rejected before nginx selects a location.
	map \$request_uri \$names_origin {
		~^/api/v1/ "*";
		default "";
	}
	server {
		listen [::]:${PORT} ipv6only=off;
		proxy_method \$upstream_method;
		add_header Access-Control-Allow-Origin \$names_origin always;
		location = /healthz {
			if (\$request_uri !~ ^/healthz([?]|$)) { return 404; }
			if (\$request_method !~ ^(GET|HEAD)$) { return 405; }
			proxy_pass http://names/readyz/names;
		}
		location ~ ^/api/v1/ {
			if (\$names_origin = "") { return 404; }
			if (\$request_method = OPTIONS) {
				# add_header in this block replaces inherited headers.
				add_header Access-Control-Allow-Origin \$names_origin always;
				add_header Access-Control-Allow-Methods "GET, POST, OPTIONS" always;
				add_header Access-Control-Allow-Headers "content-type, x-endpoint" always;
				add_header Access-Control-Max-Age 86400 always;
				return 204;
			}
			if (\$request_method !~ ^(GET|HEAD|POST)$) { return 405; }
			# No URI suffix: preserve the original escapes and query string.
			proxy_pass http://names;
		}
		location / { return 404; }
	}
}
EOF
	exit 0
fi

if [ "$#" -eq 1 ]; then
	cat <<EOF
pid /run/indexer-health/nginx.pid;
error_log /dev/stderr warn;
events { worker_connections 32; }
http {
	access_log off;
	client_body_temp_path /run/indexer-health/client;
	proxy_temp_path /run/indexer-health/proxy;
	fastcgi_temp_path /run/indexer-health/fastcgi;
	uwsgi_temp_path /run/indexer-health/uwsgi;
	scgi_temp_path /run/indexer-health/scgi;
	server {
		listen [::]:${PORT} ipv6only=off;
		location = /healthz {
			default_type text/plain;
			return 200 "backfill";
		}
		location / { return 404; }
	}
}
EOF
	exit 0
fi

: "${LAYERX_INDEXER_LISTEN:?TLS listener is required}"
: "${LAYERX_INDEXER_HEALTH_SERVER_NAME:?TLS health server name is required}"

case "$LAYERX_INDEXER_LISTEN" in
\[::\]:*) tls_port=${LAYERX_INDEXER_LISTEN##*:} ;;
*) echo "indexer: TLS listener must use all IPv6 interfaces" >&2; exit 2 ;;
esac
port "$tls_port" || { echo "indexer: invalid TLS port" >&2; exit 2; }
[ "$PORT" != "$tls_port" ] || { echo "indexer: HTTP and TLS ports must differ" >&2; exit 2; }
case "$LAYERX_INDEXER_HEALTH_SERVER_NAME" in
*[!a-zA-Z0-9.-]* | .* | *.) echo "indexer: invalid TLS health server name" >&2; exit 2 ;;
esac

cat <<EOF
pid /run/indexer-health/nginx.pid;
error_log /dev/stderr warn;
events { worker_connections 32; }
http {
	access_log off;
	client_body_temp_path /run/indexer-health/client;
	proxy_temp_path /run/indexer-health/proxy;
	fastcgi_temp_path /run/indexer-health/fastcgi;
	uwsgi_temp_path /run/indexer-health/uwsgi;
	scgi_temp_path /run/indexer-health/scgi;
	server {
		listen [::]:${PORT} ipv6only=off;
		location = /healthz {
			proxy_pass https://127.0.0.1:${tls_port};
			proxy_http_version 1.1;
			proxy_ssl_trusted_certificate /run/indexer-health/ca.pem;
			proxy_ssl_verify on;
			proxy_ssl_server_name on;
			proxy_ssl_name ${LAYERX_INDEXER_HEALTH_SERVER_NAME};
			proxy_connect_timeout 5s;
			proxy_read_timeout 5s;
		}
		location / { return 404; }
	}
}
EOF
