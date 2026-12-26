#!/bin/sh
set -eu
umask 077

[ "$#" -eq 1 ] || { echo "usage: indexer-init backfill | serve" >&2; exit 2; }
case "$1" in
backfill)
	: "${LAYERX_INDEXER_PAXSCAN_CERT_SHA256:?Paxscan TLS certificate pin is required}"
	exec /usr/local/bin/indexer-env-init backfill
	;;
serve) ;;
*) echo "usage: indexer-init backfill | serve" >&2; exit 2 ;;
esac

# Names-only serving uses the EVM source directly.
if [ "${LAYERX_INDEXER_NAMES_ONLY:-0}" = 1 ] && [ "$1" = serve ]; then
	export LAYERX_INDEXER_DB="${LAYERX_INDEXER_DB:-/data/state/indexer.sqlite}"
	mkdir -p "$(dirname "$LAYERX_INDEXER_DB")"
	if [ -z "${PORT:-}" ]; then
		exec /usr/local/bin/layerx-indexer
	fi
	export LAYERX_INDEXER_LISTEN="${LAYERX_INDEXER_LISTEN:-127.0.0.1:8095}"
fi

mkdir -p /run/indexer-health

indexer_pid=
health_pid=
cleanup() {
	[ -z "$indexer_pid" ] || kill "$indexer_pid" 2>/dev/null || true
	[ -z "$health_pid" ] || kill "$health_pid" 2>/dev/null || true
	[ -z "$indexer_pid" ] || wait "$indexer_pid" 2>/dev/null || true
	[ -z "$health_pid" ] || wait "$health_pid" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
trap 'exit 129' HUP

state_dir=$(dirname "$LAYERX_INDEXER_DB")
if [ "${LAYERX_INDEXER_NAMES_ONLY:-0}" = 1 ]; then
	/usr/local/bin/indexer-health-config names >/run/indexer-health/nginx.conf
	chown -R 4020:4020 /run/indexer-health
	chown 4020:4020 "$state_dir"
	# A previous standalone start may have left root-owned SQLite files.
	for file in "$LAYERX_INDEXER_DB" "$LAYERX_INDEXER_DB"-wal "$LAYERX_INDEXER_DB"-shm "$LAYERX_INDEXER_DB"-journal; do
		[ ! -e "$file" ] || chown -h 4020:4020 "$file"
	done
	# A wait with explicit PIDs can wait for both children. Either exit
	# makes the service unavailable, so reap the pair on the first exit.
	trap 'trap - CHLD; cleanup' EXIT
	trap 'exit 1' CHLD
	setpriv --reuid=4020 --regid=4020 --clear-groups --no-new-privs \
		/usr/local/bin/layerx-indexer &
	indexer_pid=$!
	setpriv --reuid=4020 --regid=4020 --clear-groups --no-new-privs \
		nginx -e stderr -p /run/indexer-health/ -c /run/indexer-health/nginx.conf -g 'daemon off;' &
	health_pid=$!
	wait
	exit 1
fi

if [ ! -e "$state_dir/backfill-done" ]; then
	: "${LAYERX_INDEXER_PAXSCAN_CERT_SHA256:?Paxscan TLS certificate pin is required}"
	/usr/local/bin/indexer-health-config backfill >/run/indexer-health/nginx.conf
	chown -R 4020:4020 /run/indexer-health
	setpriv --reuid=4020 --regid=4020 --clear-groups --no-new-privs \
		nginx -p /run/indexer-health/ -c /run/indexer-health/nginx.conf -g 'daemon off;' &
	health_pid=$!
	/usr/local/bin/indexer-env-init backfill &
	indexer_pid=$!
	wait "$indexer_pid"
	indexer_pid=
	kill "$health_pid"
	wait "$health_pid" || true
	health_pid=
fi

/usr/local/bin/indexer-health-config >/run/indexer-health/nginx.conf
openssl x509 -inform DER -in "${LAYERX_INDEXER_HEALTH_CA_DER:?Indexer TLS CA is required}" \
	-out /run/indexer-health/ca.pem
chown -R 4020:4020 /run/indexer-health

/usr/local/bin/indexer-env-init serve &
indexer_pid=$!
setpriv --reuid=4020 --regid=4020 --clear-groups --no-new-privs \
	nginx -p /run/indexer-health/ -c /run/indexer-health/nginx.conf -g 'daemon off;' &
health_pid=$!
wait -n "$indexer_pid" "$health_pid"
