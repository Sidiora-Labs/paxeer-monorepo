#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "${work:?}"' EXIT
inspect="$(command -v "${BRINGUP_INSPECT_BIN:-bringup-inspect}")"
mkdir -p "$work/bin" "$work/live/pool.example.test"
touch "$work/live/pool.example.test/fullchain.pem" "$work/map"
ln -s "$(realpath "$inspect")" "$work/bin/custom-inspect"
printf '%s\n' '#!/bin/sh' 'test "${1:-}" != "${REFUSE:-none}"' >"$work/bin/nginx"
cat >"$work/bin/curl" <<'MOCK'
#!/bin/sh
case "$*" in
*two.example.test) echo '{"result":"0x1b"}' ;;
*) echo '{"result":"0x20"}' ;;
esac
MOCK
chmod +x "$work/bin/nginx" "$work/bin/curl"

read_site() {
	{ echo 'pool.example.test rpc - 443 rpc -'; echo '@@sites'; cat "$1"; } >"$work/frame"
	"$inspect" edge-contract pool.example.test 443 <"$work/frame" >"$work/go"
	python3 -I "$here/edge-contract.py" pool.example.test 443 <"$work/frame" >"$work/python"
	diff "$work/go" "$work/python"
	diff <(printf '%s\n' "${@:2}") "$work/go"
}
for form in legacy tls shared; do
	read_site "$here/testdata/edge_rpc_$form.conf" one.example.test
done
echo "ok   edge_rpc_readers"

cat >"$work/base.env" <<'ENV'
EDGE_APP=map
EDGE_RPC_NAME=pool.example.test
EDGE_RPC_POOL='one.example.test two.example.test'
EDGE_RPC_MAX_LAG=6
ENV
root="$work/nginx"
site="$root/sites-available/pool.example.test.conf"
run=(env -i PATH="$work/bin:$PATH" EDGE_LOCAL=1 EDGE_NGINX_DIR="$root"
	EDGE_CERT_DIR="$work/live" EDGE_WEBROOT="$work/www" EDGE_CRON_DIR="$work/cron"
	BRINGUP_INSPECT_BIN="$work/bin/custom-inspect")

choice="$root/edge/rpc-old-tx"
check_local() {
	cmp "$site" "$work/want"
	printf '%s' "$flag" | cmp - "$choice"
	test ! -e "$root/.edge-transaction.json"
}

# No setting on a new host means direct.
"${run[@]}" "$here/edge.sh" set "$work/base.env" >/dev/null
test ! -s "$choice"
if grep -qF 'edge_rpc_old_tx' "$site"; then exit 1; fi

for flag in 1 ''; do
	{ cat "$work/base.env"; echo "EDGE_RPC_OLD_TX=$flag"; } >"$work/set.env"
	"${run[@]}" "$here/edge.sh" set "$work/set.env" >/dev/null
	if [ "$flag" = 1 ]; then
		grep -qF 'proxy_pass http://$edge_rpc_target;' "$site"
	else
		grep -qF 'proxy_pass http://edge_rpc_pool;' "$site"
		if grep -qF 'edge_rpc_old_tx' "$site"; then exit 1; fi
	fi
	read_site "$site" one.example.test two.example.test
	cp "$site" "$work/want"

	check_local
	"${run[@]}" "$here/edge.sh" render pool.example.test | cmp - "$work/want"
	"${run[@]}" "$here/edge.sh" render --dry-run "$work/base.env" | tail -n +2 | cmp - "$work/want"
	"${run[@]}" "$here/edge.sh" set "$work/base.env" >/dev/null
	check_local
	for mode in '' --locked --reconcile; do
		echo '# force rewrite' >>"$site"
		"${run[@]}" "$here/edge.sh" rerender ${mode:+"$mode"} 8>"$root/.edge-operation.lock" >/dev/null
		check_local
	done
	echo "ok   edge_rpc_rerender_${flag:-off}"

	# Import from a sender with the opposite choice, like edge-sync.
	other=1
	if [ "$flag" = 1 ]; then other=; fi
	"${run[@]}" EDGE_NGINX_DIR="$work/peer" EDGE_CRON_DIR="$work/peer-cron" EDGE_RPC_OLD_TX="$other" \
		"$here/edge.sh" set "$work/base.env" >/dev/null
	"${run[@]}" "$inspect" edge-export "$work/peer" >"$work/export"
	jq -e '.Files | has("edge/rpc-old-tx") | not' "$work/export" >/dev/null
	(
		flock -x 8
		test "$("${run[@]}" "$inspect" edge-import "$root" <"$work/export")" = changed
		printf '%s' "$flag" | cmp - "$choice"
		"${run[@]}" "$root/edge/edge.sh" rerender --imported >/dev/null
	) 8>"$root/.edge-operation.lock"
	check_local
	jq '.Files["edge/rpc-old-tx"] = .Files["edge/manifest"]' "$work/export" >"$work/invalid"
	if "${run[@]}" "$inspect" edge-import "$root" <"$work/invalid" 2>"$work/err"; then exit 1; fi
	grep -qF 'edge transfer path refused' "$work/err"
	check_local
	echo "ok   edge_rpc_import_${flag:-off}"

	# Cron installation, validation, reload and interrupted writes must
	# restore the same pair, including failures before nginx is invoked.
	: >"$work/not-a-dir"
	if "${run[@]}" EDGE_CRON_DIR="$work/not-a-dir" EDGE_RPC_OLD_TX="$other" "$here/edge.sh" set "$work/base.env" >"$work/out" 2>&1; then exit 1; fi
	grep -q 'not-a-dir' "$work/out"
	check_local
	cp "$work/cron/edge-rpc-health" "$work/previous"
	for refuse in -t -s; do
		if "${run[@]}" REFUSE="$refuse" EDGE_WEBROOT="$work/other" EDGE_RPC_OLD_TX="$other" "$here/edge.sh" set "$work/base.env" >"$work/out" 2>&1; then exit 1; fi
		grep -qF 'previous generation restored' "$work/out"
		cmp "$work/previous" "$work/cron/edge-rpc-health"
		check_local
	done
	"$inspect" edge-state begin "$root"
	printf '%s' "$other" >"$choice"
	echo '# interrupted' >>"$site"
	"${run[@]}" "$here/edge.sh" render pool.example.test | cmp - "$work/want"
	check_local
	echo "ok   edge_rpc_rollback_${flag:-off}"

	# One more good sample restores the member only with the configured lag.
	# Force write_all so a no-op health pass cannot satisfy the byte comparison.
	echo two.example.test >"$root/edge/rpc-down"
	echo 'two.example.test 0 1' >"$root/edge/rpc-streaks"
	echo '# pending refresh' >>"$site"
	command_line="$(sed -n 's/^\* \* \* \* \* root //p' "$work/cron/edge-rpc-health")"
	[[ "$command_line" == *"BRINGUP_INSPECT_BIN=$work/bin/custom-inspect "* ]]
	[[ "$command_line" != *"EDGE_RPC_OLD_TX="* ]]
	env -i PATH="$work/bin:$PATH" /bin/sh -ec "$command_line"
	test ! -s "$root/edge/rpc-down"
	cmp "$site" "$work/want"
	echo "ok   edge_rpc_cron_${flag:-off}"

	for bad in 0 '1junk' '1\n\n' '1\000'; do
		printf '%b' "$bad" >"$choice"
		if "${run[@]}" "$here/edge.sh" rerender >"$work/out" 2>&1; then exit 1; fi
		grep -qF 'EDGE_RPC_OLD_TX must be empty or 1' "$work/out"
		cmp "$site" "$work/want"
	done
	printf '%s' "$flag" >"$choice"
	check_local
	echo "ok   edge_rpc_local_invalid_${flag:-off}"
done

for bad in 0 true 2; do
	{ cat "$work/base.env"; echo "EDGE_RPC_OLD_TX=$bad"; } >"$work/set.env"
	if "${run[@]}" "$here/edge.sh" set "$work/set.env" >"$work/out" 2>&1; then exit 1; fi
	grep -qF 'EDGE_RPC_OLD_TX must be empty or 1' "$work/out"
	cmp "$site" "$work/want"
	if EDGE_RPC_OLD_TX="$bad" "$inspect" edge-rpc pool.example.test tls "$work/www" "$work/live" localhost 0 \
		"$root/edge/rpc-pool" "$root/edge/rpc-down" >"$work/out" 2>"$work/err"; then exit 1; fi
	test ! -s "$work/out"
	grep -qF 'EDGE_RPC_OLD_TX must be empty or 1' "$work/err"
done
echo "ok   edge_rpc_invalid_setting"
