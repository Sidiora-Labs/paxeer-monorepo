#!/bin/sh
set -eu
umask 077

if [ "$(id -u)" = "0" ]; then
  mkdir -p /data/paxport || echo "Could not create /data/paxport" >&2
  chown -R 1001:1001 /data/paxport || echo "Could not change data directory owner" >&2
  chown 1001:1001 /dev/stdout /dev/stderr || echo "Could not change standard stream owners" >&2
  export HOME=/home/nextjs
  exec setpriv --reuid=1001 --regid=1001 --clear-groups --no-new-privs "$0" "$@"
fi

node_pid=""
nginx_pid=""

shutdown() {
  trap - TERM INT EXIT
  [ -z "$nginx_pid" ] || kill -TERM "$nginx_pid" 2>/dev/null || true
  [ -z "$node_pid" ] || kill -TERM "$node_pid" 2>/dev/null || true
  wait 2>/dev/null || true
}

trap shutdown TERM INT EXIT

secret="${TRUSTED_PROXY_SECRET:-}"
case "$secret" in
  *[!A-Za-z0-9._~+/=-]*)
    echo "TRUSTED_PROXY_SECRET may only contain A-Z a-z 0-9 . _ ~ + / = -" >&2
    exit 1
    ;;
esac
printf 'proxy_set_header x-paxport-proxy-secret "%s";\n' "$secret" > /tmp/nginx/proxy-secret.conf

sh "$(dirname -- "$0")/render-edge-trust.sh" /tmp/nginx/edge-trust.conf

app_port="$(node /app/render-nginx.cjs /app/nginx.conf.template /tmp/nginx/nginx.conf)"

PORT="$app_port" HOSTNAME=127.0.0.1 node /app/apps/wallet/server.js &
node_pid="$!"

nginx -e /dev/stderr -c /tmp/nginx/nginx.conf -g 'daemon off;' &
nginx_pid="$!"

while kill -0 "$node_pid" 2>/dev/null && kill -0 "$nginx_pid" 2>/dev/null; do
  sleep 1
done

exit 1
