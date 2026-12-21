#!/usr/bin/env bash
set -euo pipefail

# Exercises the serial revision and the concurrent revision against loopback
# curl stand-ins. The baseline is the parent of this test's add commit.
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
repo="$(cd "$here/../.." && pwd)"
base_revision="${EDGE_HEALTH_BASE_REV:-}"
if [ -z "$base_revision" ]; then
	add_commit="$(git -C "$repo" log --all --diff-filter=A --format=%H -- tools/bringup/tests/edge-rpc-health.test.sh 2>/dev/null | tail -n 1 || true)"
	if [ -n "$add_commit" ]; then
		base_revision="$(git -C "$repo" rev-parse "$add_commit^" 2>/dev/null || true)"
	fi
fi
baseline_available=0
if [ -n "$base_revision" ] && git -C "$repo" cat-file -e "$base_revision:tools/bringup/edge.sh" 2>/dev/null; then
	baseline_available=1
else
	printf 'baseline: unavailable; skipping comparison with the old tool\n'
fi
work="$(mktemp -d)"
trap 'rm -rf -- "${work:?}"' EXIT

mkdir -p "$work/bin" "$work/tmp"
cat >"$work/bin/curl" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
url="${!#}"
host="${url#https://}"
sleep 0.25
if [ "${HEALTH_SILENT:-}" = all ] || [ "$host" = "${HEALTH_SILENT:-}" ]; then
	exit 22
fi
now_ms="$(date +%s%3N)"
elapsed_ms=$((now_ms - HEALTH_START_MS))
height=$((100000 + elapsed_ms * 5 / 1000))
if [ "$host" = "${HEALTH_LAG:-}" ]; then
	height=$((height - 30))
fi
printf '{"result":"0x%x"}\n' "$height"
EOF
chmod 0755 "$work/bin/curl"
cat >"$work/bin/bringup-inspect" <<'EOF'
#!/usr/bin/env bash
case "${1:-}" in
edge-state|edge-reload|edge-rpc) exit 0 ;;
*) exit 0 ;;
esac
EOF
chmod 0755 "$work/bin/bringup-inspect"
cat >"$work/bin/nginx" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
chmod 0755 "$work/bin/nginx"

if [ "$baseline_available" -eq 1 ]; then
	git -C "$repo" show "$base_revision:tools/bringup/edge.sh" >"$work/edge-before.sh"
fi
cp "$here/edge.sh" "$work/edge-after.sh"
chmod 0755 "$work/edge-after.sh"
[ "$baseline_available" -eq 0 ] || chmod 0755 "$work/edge-before.sh"

pool="$work/pool"
for port in $(seq 18700 18715); do
	printf '127.0.0.1:%s\n' "$port"
done >"$pool"

run_pass() {
	local script="$1" state="$2" status started finished elapsed line down
	started="$(date +%s%3N)"
	set +e
	PATH="$work/bin:$PATH" TMPDIR="$work/tmp" EDGE_LOCAL=1 EDGE_NGINX_DIR="$state" \
		BRINGUP_INSPECT_BIN="$work/bin/bringup-inspect" EDGE_RPC_MAX_LAG=10 \
		HEALTH_START_MS="$started" HEALTH_SILENT="${HEALTH_SILENT:-}" HEALTH_LAG="${HEALTH_LAG:-}" \
		"$script" rpc-health >"$state.out" 2>&1
	status=$?
	set -e
	finished="$(date +%s%3N)"
	elapsed=$((finished - started))
	line="$(cat "$state.out")"
	down="$(awk '{for (i = 1; i <= NF; i++) if ($i == "down,") print $(i - 1)}' <<<"$line")"
	printf '%s\t%s\t%s\t%s\n' "$status" "$elapsed" "${down:-0}" "$line"
}

prepare_state() {
	local state="$1"
	mkdir -p "$state/edge"
	: >"$state/edge/manifest"
	cp "$pool" "$state/edge/rpc-pool"
	: >"$state/edge/rpc-down"
}

run_side() {
	local label="$1" script="$2" state="$work/$1" pass row leftovers
	prepare_state "$state"
	printf '%s\n' "$label"
	printf 'pass\tstatus\tms\tdown\tmessage\n'
	for pass in $(seq 1 10); do
		row="$(run_pass "$script" "$state")"
		printf '%s\t%s\n' "$pass" "$row"
		[ "${row%%$'\t'*}" -eq 0 ]
		leftovers=("$work/tmp"/*)
		if [ -e "${leftovers[0]:-}" ]; then
			printf 'temporary directory remained after %s pass %s\n' "$label" "$pass" >&2
			return 1
		fi
	done
}

if [ "$baseline_available" -eq 1 ]; then
	run_side before "$work/edge-before.sh" | tee "$work/before.table"
fi
run_side present "$work/edge-after.sh" | tee "$work/after.table"

if ! find "$work/tmp" -mindepth 1 -print -quit | grep -q .; then
	present_tmp_clean=1
else
	present_tmp_clean=0
fi

after_state="$work/special"
prepare_state "$after_state"
silent="127.0.0.1:18700"
lagging="127.0.0.1:18701"
special_down_ok=1
for pass in $(seq 1 10); do
	row="$(HEALTH_SILENT="$silent" HEALTH_LAG="$lagging" run_pass "$work/edge-after.sh" "$after_state")"
	status="${row%%$'\t'*}"
	rest="${row#*$'\t'}"
	down="${rest#*$'\t'}"; down="${down%%$'\t'*}"
	message="${row##*$'\t'}"
	case "$message" in
		*"14 up, 2 down,"*) ;;
		*) special_down_ok=0 ;;
	esac
	[ "$status" -eq 0 ] || special_down_ok=0
	printf 'special\t%s\t%s\n' "$pass" "$row"
done

early_state="$work/early"
prepare_state "$early_state"
set +e
HEALTH_SILENT=all run_pass "$work/edge-after.sh" "$early_state" >"$work/early.out"
early_status="$(cut -f1 "$work/early.out")"
set -e
if [ "$early_status" -eq 1 ] && ! find "$work/tmp" -mindepth 1 -print -quit | grep -q .; then
	early_clean=1
else
	early_clean=0
fi

if ! find "$work/tmp" -mindepth 1 -print -quit | grep -q .; then
	tmp_ok=1
else
	tmp_ok=0
fi

if [ "$baseline_available" -eq 1 ]; then
	before_wrong="$(awk -F '\t' 'NR > 2 && $4 > 0 {n++} END {print n + 0}' "$work/before.table")"
	before_median_ms="$(awk -F '\t' 'NR > 2 {print $3}' "$work/before.table" | sort -n | awk 'NR == 5 {a = $1} NR == 6 {print int((a + $1) / 2)}')"
else
	before_wrong=skipped
	before_median_ms=skipped
fi
after_wrong="$(awk -F '\t' 'NR > 2 && $4 > 0 {n++} END {print n + 0}' "$work/after.table")"
after_median_ms="$(awk -F '\t' 'NR > 2 {print $3}' "$work/after.table" | sort -n | awk 'NR == 5 {a = $1} NR == 6 {print int((a + $1) / 2)}')"
printf 'RESULT before_wrong=%s after_wrong=%s before_median_ms=%s after_median_ms=%s special_down=%s present_tmp_clean=%s tmp_clean=%s early_status=%s early_clean=%s\n' \
	"$before_wrong" "$after_wrong" "$before_median_ms" "$after_median_ms" "$special_down_ok" "$present_tmp_clean" "$tmp_ok" "$early_status" "$early_clean"

[ "$baseline_available" -eq 0 ] || [ "$before_wrong" -ge 1 ]
[ "$after_wrong" -eq 0 ]
[ "$after_median_ms" -lt 1000 ]
[ "$special_down_ok" -eq 1 ]
[ "$present_tmp_clean" -eq 1 ]
[ "$tmp_ok" -eq 1 ]
[ "$early_clean" -eq 1 ]
