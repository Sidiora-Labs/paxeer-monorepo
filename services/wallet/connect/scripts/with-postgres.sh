#!/bin/sh
set -eu

if [ "$#" -eq 0 ]; then
  echo 'Usage: with-postgres.sh <command> [arguments...]' >&2
  exit 64
fi

service_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
pg_bin=${POSTGRES_BIN:-/usr/lib/postgresql/16/bin}
if [ ! -x "$pg_bin/initdb" ] || [ ! -x "$pg_bin/pg_ctl" ]; then
  echo 'PostgreSQL 16 binaries are required; set POSTGRES_BIN to their directory.' >&2
  exit 69
fi
case "$("$pg_bin/initdb" --version)" in
  *' 16.'*) ;;
  *) echo 'PostgreSQL 16 is required.' >&2; exit 69 ;;
esac

identity=direct
if [ "$(id -u)" -eq 0 ]; then
  # A user namespace also works when the outer namespace maps only UID 0.
  if command -v unshare >/dev/null 2>&1 &&
      unshare --user --map-user=65534 --map-group=65534 true 2>/dev/null; then
    identity=namespace
  elif command -v runuser >/dev/null 2>&1 &&
      runuser -u postgres -- true 2>/dev/null; then
    identity=account
  else
    echo 'PostgreSQL requires a non-root identity: enable user namespaces or a mapped database account.' >&2
    exit 69
  fi
fi

as_database_user() {
  case "$identity" in
    namespace) unshare --user --map-user=65534 --map-group=65534 -- "$@" ;;
    account) runuser -u postgres -- "$@" ;;
    direct) "$@" ;;
  esac
}

mkdir -p "$service_dir/node_modules/.cache"
cluster_dir=$(mktemp -d "$service_dir/node_modules/.cache/connect-postgres.XXXXXX")
child_pid=
cleanup() {
  status=$?
  trap - EXIT HUP INT TERM
  if [ -n "$child_pid" ]; then
    kill -TERM "$child_pid" 2>/dev/null || true
    wait "$child_pid" 2>/dev/null || true
  fi
  as_database_user "$pg_bin/pg_ctl" -D "$cluster_dir/data" -m immediate -w stop >/dev/null 2>&1 || true
  rm -rf -- "$cluster_dir"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

if [ "$identity" = account ]; then
  chown postgres "$cluster_dir"
fi

as_database_user "$pg_bin/initdb" -D "$cluster_dir/data" -U connect_test --auth=trust --encoding=UTF8 --no-locale >"$cluster_dir/init.log" 2>&1 || {
  echo 'Could not initialize the temporary PostgreSQL cluster.' >&2
  exit 1
}

attempt=0
while :; do
  port=$(node --input-type=module -e '
    import { createServer } from "node:net";
    const server = createServer();
    server.on("error", () => process.exit(1));
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => process.stdout.write(String(port)));
    });
  ')
  # Only TCP is needed; Unix sockets have a short platform-dependent path limit.
  if as_database_user "$pg_bin/pg_ctl" -D "$cluster_dir/data" -l "$cluster_dir/server.log" \
    -o "-h 127.0.0.1 -p $port -c unix_socket_directories='' -c fsync=off" -w -t 15 start >/dev/null 2>&1; then
    break
  fi
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 5 ]; then
    echo 'Could not start the temporary PostgreSQL cluster.' >&2
    exit 1
  fi
done

CONNECT_DATABASE_URL="postgresql://connect_test@127.0.0.1:$port/template1"
export CONNECT_DATABASE_URL
exec 3<&0
"$@" <&3 3<&- &
child_pid=$!
exec 3<&-
status=0
wait "$child_pid" || status=$?
child_pid=
exit "$status"
