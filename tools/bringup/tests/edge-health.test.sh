#!/usr/bin/env bash
# shellcheck disable=SC2120,SC2119
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "${work:?}"' EXIT
bin="$work/bin"
mkdir -p "$bin" "$work/nginx/edge"

cat >"$bin/curl" <<'CURL'
#!/usr/bin/env bash
set -euo pipefail
host="${@: -1}"
host="${host#https://}"
printf '%s\n' "$host" >>"$FAKE_RPC_LOG"
sleep 0.08
while read -r member height; do
  [ "$member" = "$host" ] || continue
  [ "$height" = silent ] && exit 1
  printf '{"result":"0x%x"}\n' "$height"
  exit 0
done <"$FAKE_RPC_MAP"
exit 1
CURL
chmod +x "$bin/curl"
cat >"$bin/nginx" <<'NGINX'
#!/usr/bin/env bash
exit 0
NGINX
chmod +x "$bin/nginx"
cat >"$bin/inspect" <<'INSPECT'
#!/usr/bin/env bash
case "$1" in
  edge-state|edge-reload) exit 0 ;;
  edge-rpc) printf '# fake rpc render\n' ;;
  *) exit 0 ;;
esac
INSPECT
chmod +x "$bin/inspect"

run_health() {
  PATH="$bin:$PATH" BRINGUP_INSPECT_BIN="$bin/inspect" \
    EDGE_NGINX_DIR="$work/nginx" FAKE_RPC_MAP="$work/map" FAKE_RPC_LOG="$work/curl.log" \
    "$here/edge.sh" rpc-health "$@"
}

set_pool() {
  : >"$work/nginx/edge/rpc-down"
  printf '%s\n' "$@" >"$work/nginx/edge/rpc-pool"
  printf '%s rpc - 443 rpc -\n' "${1}" >"$work/nginx/edge/manifest"
  rm -f "$work/nginx/edge/rpc-streaks" "$work/nginx/edge/rpc-report-streaks"
}

write_map() {
  : >"$work/map"
  while [ "$#" -gt 0 ]; do
    printf '%s %s\n' "$1" "$2" >>"$work/map"
    shift 2
  done
}

members=(127.0.0.1:18001 127.0.0.1:18002 127.0.0.1:18003 127.0.0.1:18004 127.0.0.1:18005 127.0.0.1:18006 127.0.0.1:18007 127.0.0.1:18008 127.0.0.1:18009)
set_pool "${members[@]}"
write_map "${members[0]}" 100 "${members[1]}" 100 "${members[2]}" 100 "${members[3]}" 100 \
  "${members[4]}" 100 "${members[5]}" 100 "${members[6]}" 100 "${members[7]}" 100 "${members[8]}" 96
: >"$work/curl.log"
start_ms=$(date +%s%3N)
run_health >/dev/null
elapsed=$(( $(date +%s%3N) - start_ms ))
[ "$(wc -l <"$work/curl.log")" -eq 9 ]
[ "$elapsed" -lt 650 ]
[ ! -s "$work/nginx/edge/rpc-down" ]
run_health >/dev/null
grep -qxF "${members[8]}" "$work/nginx/edge/rpc-down"

# The limit is inclusive, so three blocks behind never enters the bad streak.
set_pool "${members[@]}"
write_map "${members[0]}" 100 "${members[1]}" 100 "${members[2]}" 100 "${members[3]}" 100 \
  "${members[4]}" 100 "${members[5]}" 100 "${members[6]}" 100 "${members[7]}" 100 "${members[8]}" 97
run_health >/dev/null
run_health >/dev/null
[ ! -s "$work/nginx/edge/rpc-down" ]

# A silent member follows the same two-pass removal rule.
set_pool "${members[@]}"
write_map "${members[0]}" 100 "${members[1]}" 100 "${members[2]}" 100 "${members[3]}" 100 \
  "${members[4]}" 100 "${members[5]}" 100 "${members[6]}" 100 "${members[7]}" 100 "${members[8]}" silent
run_health >/dev/null
[ ! -s "$work/nginx/edge/rpc-down" ]
run_health >/dev/null
grep -qxF "${members[8]}" "$work/nginx/edge/rpc-down"

# A down member needs two consecutive in-limit passes to rejoin.
write_map "${members[0]}" 100 "${members[1]}" 100 "${members[2]}" 100 "${members[3]}" 100 \
  "${members[4]}" 100 "${members[5]}" 100 "${members[6]}" 100 "${members[7]}" 100 "${members[8]}" 100
run_health >/dev/null
grep -qxF "${members[8]}" "$work/nginx/edge/rpc-down"
run_health >/dev/null
[ ! -s "$work/nginx/edge/rpc-down" ]

# Eight nearest members survive when all eight other members become unhealthy.
floor_members=()
for n in $(seq 1 16); do floor_members+=("127.0.0.1:$((18100 + n))"); done
set_pool "${floor_members[@]}"
args=()
for i in "${!floor_members[@]}"; do
  if [ "$i" -lt 8 ]; then height=$((100 + i)); else height=50; fi
  args+=("${floor_members[$i]}" "$height")
done
write_map "${args[@]}"
run_health >/dev/null
run_health >/dev/null
[ "$(wc -l <"$work/nginx/edge/rpc-down")" -eq 8 ]
for i in $(seq 1 8); do
  if grep -qxF "${floor_members[$((i - 1))]}" "$work/nginx/edge/rpc-down"; then exit 1; fi
done

# Report-only persists shadow streaks but preserves both live file hashes.
set_pool "${members[@]}"
write_map "${members[0]}" 100 "${members[1]}" 100 "${members[2]}" 100 "${members[3]}" 100 \
  "${members[4]}" 100 "${members[5]}" 100 "${members[6]}" 100 "${members[7]}" 100 "${members[8]}" 96
: >"$work/nginx/edge/rpc-down"
pool_hash=$(sha256sum "$work/nginx/edge/rpc-pool")
down_hash=$(sha256sum "$work/nginx/edge/rpc-down")
first=$(EDGE_RPC_REPORT_ONLY=1 run_health)
if grep -q "WOULD_REMOVE ${members[8]}" <<<"$first"; then exit 1; fi
second=$(EDGE_RPC_REPORT_ONLY=1 run_health)
grep -q "WOULD_REMOVE ${members[8]}" <<<"$second"
[ "$(sha256sum "$work/nginx/edge/rpc-pool")" = "$pool_hash" ]
[ "$(sha256sum "$work/nginx/edge/rpc-down")" = "$down_hash" ]

printf '%s\n' "${members[8]}" >"$work/nginx/edge/rpc-down"
write_map "${members[0]}" 100 "${members[1]}" 100 "${members[2]}" 100 "${members[3]}" 100 \
  "${members[4]}" 100 "${members[5]}" 100 "${members[6]}" 100 "${members[7]}" 100 "${members[8]}" 100
EDGE_RPC_REPORT_ONLY=1 run_health >/dev/null
restore_report=$(EDGE_RPC_REPORT_ONLY=1 run_health)
grep -q "WOULD_RESTORE ${members[8]}" <<<"$restore_report"

# An explicit override remains honored.
set_pool "${members[@]}"
write_map "${members[0]}" 100 "${members[1]}" 100 "${members[2]}" 100 "${members[3]}" 100 \
  "${members[4]}" 100 "${members[5]}" 100 "${members[6]}" 100 "${members[7]}" 100 "${members[8]}" 96
EDGE_RPC_MAX_LAG=4 run_health >/dev/null
EDGE_RPC_MAX_LAG=4 run_health >/dev/null
[ ! -s "$work/nginx/edge/rpc-down" ]

echo "edge-health.test: all cases passed"
