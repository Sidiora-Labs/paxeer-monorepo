#!/usr/bin/env bash
set -euo pipefail

usage() {
	cat <<'EOF'
usage: tools/bringup/edge.sh add <name>[:<port>] <railway|box|stream> <host:port> <sni|-> | register <name> <host>[:<port>]
       tools/bringup/edge.sh remove <name> | render <name> | render --dry-run <env-file> | list
       tools/bringup/edge.sh set <env-file> [--render-only] | rpc-health | rerender

Serves a public name on the edge host, where the *.paxeer.network wildcard
lands, by proxying it to the upstream its map line names. Acts on this host
when the host map's EDGE_HOST resolves to one of its addresses (or
EDGE_LOCAL=1), over ssh to EDGE_HOST otherwise. Only names this script
registered are ever rendered, changed or removed; the manifest it owns,
EDGE_NGINX_DIR/edge/manifest, holds one
"<name> <http|stream|rpc> <upstream> <port> <railway|box|stream|rpc> <sni|->"
line per name and port.

Upstream modes, one per map line (tools/bringup/edge-apps.example):
  railway  the TLS site proxies to https://<host:port>, the service's Railway
           public domain, with Host and the TLS name (proxy_ssl_server_name on,
           proxy_ssl_name) set to that domain, or to <sni> when given, verified
           against the system roots and re-resolved every 30 seconds.
  box      the TLS site proxies to a box at <host:port>: plain http when <sni>
           is -, https otherwise with the TLS name <sni> verified against the
           internal CA at /etc/layerx/ca.crt. Host stays the public name.
  stream   an nginx stream block passes TLS through unchanged by SNI to the box
           at <host:port>, so client certificates reach it. <name>:<port> sets
           the public port, which defaults to the upstream's; on a port the
           HTTP names share (443) those names move behind the stream block to a
           loopback listener that keeps the client address. <sni> is -.
Both HTTP modes pass X-Forwarded-Host, X-Forwarded-For, X-Real-IP,
X-Forwarded-Proto, Upgrade and Connection.

add       renders the name: an HTTP name gets
          EDGE_NGINX_DIR/sites-available/<name>.conf with the plain listener
          and the ACME location first, the certbot certificate for the name
          over HTTP-01 when absent (renewed by certbot's timer, which reloads
          nginx), then its TLS server; a stream name gets its port's stream
          block. Every step runs nginx -t and reloads; a refused validation or reload
          restores the previous acknowledged generation on disk. Prints
          "added <name> mode=<mode> upstream=<host:port> port=<port>".
register  add <name> railway <host>:<port, default 443> -.
remove    deletes every site or stream entry of the name and reloads; prints
          "removed <name>".
render    prints the files add renders for a registered name: the TLS site of
          an HTTP name, the stream block of each port of a stream name.
          --dry-run renders the whole set of <env-file> as set would and
          prints every file, each after a "# <path>" line naming where set
          writes it, without writing anything; it runs on this host.
list      prints the manifest.
set       registers the whole served set from <env-file> on this host: every
          line of the map file EDGE_APP names (relative to the env file), and
          the balanced RPC name EDGE_RPC_NAME (default rpc.paxeer.network) over
          the full nodes of EDGE_RPC_POOL (space-separated public RPC names).
          Names registered otherwise stay. Renders, runs nginx -t, reloads,
          keeps a copy of this script in EDGE_NGINX_DIR/edge and installs
          EDGE_CRON_DIR/edge-rpc-health running rpc-health every minute.
          --render-only writes the files without the checks, the reload and
          the cron entry. No certbot runs: edge-sync.sh obtains the
          certificates on the primary edge; a name without one keeps its plain
          listener.
rpc-health
          asks every pool member in parallel for eth_blockNumber, compares the
          answers with the second highest (sole answer if only one), and applies a two-pass
          hysteresis with an eight-member floor. EDGE_RPC_MAX_LAG defaults to 3.
          EDGE_RPC_REPORT_ONLY=1 uses a separate shadow streak file and prints
          WOULD_REMOVE/WOULD_RESTORE without changing the pool or down file.
          A silent or malformed answer increments an up member's removal streak
          and resets a down member's restore streak; a pass with no valid head
          leaves state unchanged.
          Exits 1 and leaves state unchanged when no member answers.
rerender  renders every registered name from the state on this host, runs
          nginx -t and reloads (edge-sync.sh runs it on the secondary edges).

Environment:
  BRINGUP_HOSTS_FILE  the private host map naming EDGE_HOST; never printed
  EDGE_LOCAL          1 acts on this host without reading the host map
  EDGE_NGINX_DIR      nginx configuration root, default /etc/nginx
  EDGE_WEBROOT        ACME webroot, default /var/www/certbot
  EDGE_CERT_DIR       certbot live directory, default /etc/letsencrypt/live
  EDGE_RESOLVER       resolver nginx uses for the upstreams; set EDGE_RESOLVER to the
                      operator DNS server (example 192.0.2.53); defaults to the
                      local system resolver
  EDGE_CRON_DIR       where set installs the rpc-health entry, default /etc/cron.d
  EDGE_RPC_OLD_TX     1 enables the local old transaction helper, empty uses the pool directly
                      set saves this choice in edge/rpc-old-tx on this host only
                      unset keeps the saved value (default direct)
  EDGE_RPC_MAX_LAG    blocks a member may lag the second highest, default 3
  EDGE_RPC_REPORT_ONLY  1 reports the same decision without changing live files

Browser sponsorship uses this same public name for /gas-station/quote and
/v1/wallet/sponsored/{submit,status}. The station process must set
GAS_STATION_BROWSER_ORIGINS to comma-separated exact wallet origins; HTTPS
origins or loopback HTTP are accepted. Origin and preflight headers pass to
the serving upstream, which owns the refusal policy. No wildcard CORS is added.

Exits 1 when a step fails or a name is refused, 2 on a usage error.
EOF
}

dns_re='^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
upstream_re='^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?:[0-9]{1,5}$'
box_ca=/etc/layerx/ca.crt

nginx_dir="${EDGE_NGINX_DIR:-/etc/nginx}"
webroot="${EDGE_WEBROOT:-/var/www/certbot}"
cert_dir="${EDGE_CERT_DIR:-/etc/letsencrypt/live}"
resolver="${EDGE_RESOLVER:-127.0.0.53}"
cron_dir="${EDGE_CRON_DIR:-/etc/cron.d}"
state="$nginx_dir/edge"
manifest="$state/manifest"
rpc_pool="$state/rpc-pool"
rpc_down="$state/rpc-down"
rpc_streaks="$state/rpc-streaks"
rpc_report_streaks="$state/rpc-report-streaks"
stream_root="$nginx_dir/modules-enabled/99-edge-stream.conf"
marker="# rendered by tools/bringup/edge.sh; edit the manifest through it, not this file"
# The HTTP names listen here, behind the stream block, once a stream name
# shares their port.
loopback_port=10443
inner_port=10444
# Pool member i of the balanced RPC name is a loopback server on this port + i
# that carries the member's own SNI and Host.
rpc_member_base=18700

die() {
	echo "edge: $*" >&2
	exit 1
}

# on_edge: true when EDGE_LOCAL=1 or EDGE_HOST (user@ stripped) resolves to an
# address of this host.
on_edge() {
	local addr
	[ "${EDGE_LOCAL:-}" != 1 ] || return 0
	if [ -z "${BRINGUP_HOSTS_FILE:-}" ] || [ ! -r "$BRINGUP_HOSTS_FILE" ]; then
		echo "edge: BRINGUP_HOSTS_FILE is unset or unreadable" >&2
		exit 2
	fi
	# shellcheck disable=SC1090
	. "$BRINGUP_HOSTS_FILE"
	[ -n "${EDGE_HOST:-}" ] || {
		echo "edge: BRINGUP_HOSTS_FILE lacks EDGE_HOST" >&2
		exit 2
	}
	for addr in $(getent ahosts "${EDGE_HOST#*@}" | awk '{print $1}' | sort -u); do
		ip -o addr show | awk '{print $4}' | cut -d/ -f1 | grep -qxF -- "$addr" && return 0
	done
	return 1
}

# entry <name>: prints the manifest line of the name, status 1 when none.
entry() {
	[ -r "$manifest" ] && awk -v n="$1" '$1 == n {print; found=1} END {exit !found}' "$manifest"
}

# stream_ports / http_shared <port>: the ports stream names use, and whether a
# stream name uses the HTTP port.
stream_ports() {
	[ -r "$manifest" ] && awk '$2 == "stream" {print $4}' "$manifest" | sort -un
}
http_shared() {
	stream_ports | grep -qx 443
}

# upstream_tls <tls name> <trusted roots>: the verified upstream TLS lines.
upstream_tls() {
	printf '\t\tproxy_ssl_server_name on;\n\t\tproxy_ssl_name %s;\n\t\tproxy_ssl_verify on;\n\t\tproxy_ssl_verify_depth 4;\n\t\tproxy_ssl_trusted_certificate %s;\n' "$1" "$2"
}

# render_http <name> <railway|box|-> <host:port> <sni|-> <tls|plain>: the site
# of an HTTP name; a plain site carries only the port 80 listener.
render_http() {
	local shared=0
	if http_shared; then shared=1; fi
	"${BRINGUP_INSPECT_BIN:-bringup-inspect}" edge-http "$1" "$2" "$3" "$4" "$5" "$webroot" "$cert_dir" "$resolver" "$shared"
}

check_old_tx() {
	case "${EDGE_RPC_OLD_TX:-}" in
	"" | 1) ;;
	*) die "EDGE_RPC_OLD_TX must be empty or 1" ;;
	esac
}

# Read after recovery, under the same lock as the manifest. Only an
# absent variable inherits the host choice. Compare bytes before using it.
load_old_tx() {
	local file="$1/rpc-old-tx"
	if [[ ! -v EDGE_RPC_OLD_TX ]]; then
		EDGE_RPC_OLD_TX=
		if [ -e "$file" ] || [ -L "$file" ]; then
			[ -f "$file" ] && [ ! -L "$file" ] && [ -r "$file" ] || die "invalid rpc-old-tx file"
			if [ -s "$file" ]; then
				printf 1 | cmp -s - "$file" || die "EDGE_RPC_OLD_TX must be empty or 1"
				EDGE_RPC_OLD_TX=1
			fi
		fi
	fi
	check_old_tx
}

# Resolve in parallel. Unavailable names use nginx DNS on a fresh render.
# Health compares successful answers only and reuses the same sample to render.
rpc_answer_file=
rpc_addresses() (
	local dir host i=0
	dir="$(mktemp -d "${TMPDIR:-/tmp}/edge-address.XXXXXX")"
	trap 'rm -rf -- "${dir:?}"' EXIT
	while read -r host; do
		[[ "$host" =~ $dns_re ]] || die "invalid RPC member"
		(
			if rows="$(timeout 5s getent ahostsv4 "$host")"; then
				awk -v name="$host" '$2 == "STREAM" {print name, $1}' <<<"$rows"
			fi
		) >"$dir/$i" &
		i=$((i + 1))
	done <"$rpc_pool"
	wait
	LC_ALL=C sort -u "$dir"/*
)

rpc_moved() {
	# A failed lookup alone must never drop a working upstream.
	awk '
		FILENAME == ARGV[1] {
			if ($1 == "server" && $2 ~ /^[0-9.]+:443$/ && $3 == "max_fails=0;" && $4 == "#") {
				sub(/:443$/, "", $2)
				old[$5] = old[$5] " " $2
			}
			next
		}
		{ now[$1] = now[$1] " " $2 }
		END { for (name in now) if (now[name] != old[name]) exit 0; exit 1 }
	' "$1" "$rpc_answer_file"
}

# render_rpc <name> <tls|plain>: the balanced RPC site. Each pool member gets a
# loopback server that proxies to it under its own name; the public server
# balances over those loopback servers, skipping the members rpc-health marked
# down.
render_rpc() {
	local shared=0
	if http_shared; then shared=1; fi
	local -a args=(edge-rpc "$1" "$2" "$webroot" "$cert_dir" "$resolver" "$shared" "$rpc_pool" "$rpc_down")
	if [ "${EDGE_RPC_OLD_TX:-}" = 1 ] && [ "$2" = tls ]; then
		{
			if [ -n "$rpc_answer_file" ]; then cat "$rpc_answer_file"; else rpc_addresses; fi
		} | EDGE_RPC_OLD_TX=1 "${BRINGUP_INSPECT_BIN:-bringup-inspect}" "${args[@]}" --addresses
	else
		EDGE_RPC_OLD_TX="${EDGE_RPC_OLD_TX:-}" "${BRINGUP_INSPECT_BIN:-bringup-inspect}" "${args[@]}"
	fi
}

# render_stream <port>: the stream servers of one port from the manifest. On
# the HTTP port the outer server carries the client address in a PROXY header
# to the loopback HTTP listener, and an inner server strips it again before the
# bytes reach the app, so the app sees the client's TLS untouched.
render_stream() {
	"${BRINGUP_INSPECT_BIN:-bringup-inspect}" edge-stream "$1" "$resolver" <"$manifest"
}

# unrendered_listeners <port>: enabled sites this script did not render that
# listen on the port beyond loopback.
unrendered_listeners() {
	local f
	for f in "$nginx_dir"/sites-enabled/*; do
		[ -e "$f" ] || continue
		head -n 1 "$f" | grep -qxF "$marker" && continue
		grep -qE "^[[:space:]]*listen[[:space:]]+(\[::\]:|0\.0\.0\.0:)?$1([[:space:]]|;)" "$f" && basename "$f"
	done
	return 0
}

# claimed_elsewhere <name>: an enabled site this script did not render serves
# the name.
claimed_elsewhere() {
	local f
	for f in "$nginx_dir"/sites-enabled/*; do
		[ -e "$f" ] || continue
		head -n 1 "$f" | grep -qxF "$marker" && continue
		grep -qE "^[[:space:]]*server_name[^;]*[[:space:]]${1//./\\.}[[:space:];]" "$f" && return 0
	done
	return 1
}

# A journal outside the transferred edge directory survives a refused reload
# or an interrupted process. Hold the operation lock across all CLI calls.
edge_recover() {
	mkdir -p "$nginx_dir"
	exec 8>"$nginx_dir/.edge-operation.lock"
	flock -x 8
	"${BRINGUP_INSPECT_BIN:-bringup-inspect}" edge-state recover "$nginx_dir"
}

snapshot() {
	"${BRINGUP_INSPECT_BIN:-bringup-inspect}" edge-state begin "$nginx_dir"
}
restore() {
	"${BRINGUP_INSPECT_BIN:-bringup-inspect}" edge-state rollback "$nginx_dir"
}

apply() {
	local out validation=0 reload=-1
	out="$(nginx -t 2>&1)" || validation=$?
	if [ "$validation" -eq 0 ]; then
		reload=0
		out="$(nginx -s reload 2>&1)" || reload=$?
	fi
	if ! "${BRINGUP_INSPECT_BIN:-bringup-inspect}" edge-reload "$nginx_dir" "$validation" "$reload"; then
		die "nginx refused the change, previous generation restored: $(tail -n 2 <<<"$out" | tr '\n' ' ')"
	fi
}

# map_line <name>[:<port>] <railway|box|stream> <host:port> <sni|->: checks one
# map line and prints its manifest line.
map_line() {
	"${BRINGUP_INSPECT_BIN:-bringup-inspect}" edge-map "$@"
}

# read_map <file>: the manifest lines of every map line; blank lines and lines
# starting with # are skipped.
read_map() {
	local name kind up sni extra lines="" dup
	while IFS=$'\t' read -r name kind up sni extra || [ -n "$name" ]; do
		case "$name" in '' | '#'*) continue ;; esac
		[ -n "$sni" ] && [ -z "$extra" ] || die "$1: want four tab-separated fields: $name"
		lines+="$(map_line "$name" "$kind" "$up" "$sni")"$'\n' || exit 1
	done <"$1"
	dup="$(awk 'NF {print $1 ":" $4}' <<<"$lines" | sort | uniq -d | paste -sd, -)"
	[ -z "$dup" ] || die "$1: names mapped twice on one port: $dup"
	printf '%s' "$lines"
}

# write_all: renders every registered name's files from the manifest; an HTTP
# name gets only its plain listener unless its certificate is present.
write_all() {
	local name mode up port kind sni tls port_file
	mkdir -p "$state/stream" "$nginx_dir/sites-available" "$nginx_dir/sites-enabled" "$nginx_dir/modules-enabled"
	rm -f -- "$state"/stream/*.conf
	while read -r name mode up port kind sni; do
		[ -n "$name" ] || continue
		case "$mode:$kind" in
		http:railway | http:box | rpc:rpc | stream:stream) ;;
		*) die "manifest line of $name has no upstream mode this script renders; register it again: $name $mode $up $port" ;;
		esac
		if [ "$mode" = http ] || [ "$mode" = rpc ]; then
			tls=tls
			[ -r "$cert_dir/$name/fullchain.pem" ] || tls=plain
			if [ "$mode" = rpc ]; then
				render_rpc "$name" "$tls" >"$nginx_dir/sites-available/$name.conf"
			else
				render_http "$name" "$kind" "$up" "$sni" "$tls" >"$nginx_dir/sites-available/$name.conf"
			fi
			ln -sfn "$nginx_dir/sites-available/$name.conf" "$nginx_dir/sites-enabled/$name.conf"
		fi
	done <"$manifest"
	for port in $(stream_ports); do
		port_file="$state/stream/$port.conf"
		render_stream "$port" >"$port_file"
	done
	if [ -n "$(stream_ports)" ]; then
		printf '%s\nstream {\n\tinclude %s/stream/*.conf;\n}\n' "$marker" "$state" >"$stream_root"
	else
		rm -f -- "$stream_root"
	fi
}

stream_module_loaded() {
	grep -lqs 'ngx_stream_module' "$nginx_dir"/modules-enabled/*.conf
}

edge_add() {
	local line name mode up port users
	line="$(map_line "$@")" || exit 1
	read -r name mode up port _ <<<"$line"
	if claimed_elsewhere "$name"; then
		die "refuse $name: a site this script did not render serves it"
	fi
	if [ "$mode" = stream ]; then
		stream_module_loaded || die "refuse $name: the nginx stream module is not loaded (package libnginx-mod-stream)"
		users="$(unrendered_listeners "$port" | paste -sd, -)"
		[ -z "$users" ] || die "refuse $name port=$port: sites this script did not render listen on it: $users"
	fi
	mkdir -p "$state" "$webroot"
	touch "$manifest"
	snapshot
	awk -v n="$name" -v p="$port" '!($1 == n && $4 == p)' "$manifest" >"$manifest.new"
	echo "$line" >>"$manifest.new"
	sort -o "$manifest.new" "$manifest.new"
	mv "$manifest.new" "$manifest"
	if [ "$mode" = stream ]; then
		rm -f -- "$nginx_dir/sites-enabled/$name.conf" "$nginx_dir/sites-available/$name.conf"
		write_all
		apply
	else
		write_all
		apply
		if [ ! -r "$cert_dir/$name/fullchain.pem" ]; then
			certbot certonly --webroot -w "$webroot" -d "$name" --cert-name "$name" \
				--non-interactive --agree-tos --keep-until-expiring \
				--deploy-hook 'systemctl reload nginx' >/dev/null 2>&1 ||
				die "certbot could not obtain a certificate for $name; its plain listener stays"
			snapshot
			write_all
			apply
		fi
	fi
	echo "added $name mode=$mode upstream=$up port=$port"
}

edge_remove() {
	local name="$1"
	entry "$name" >/dev/null || die "not registered: $name"
	snapshot
	awk -v n="$name" '$1 != n' "$manifest" >"$manifest.new"
	mv "$manifest.new" "$manifest"
	rm -f -- "$nginx_dir/sites-enabled/$name.conf" "$nginx_dir/sites-available/$name.conf"
	write_all
	apply
	echo "removed $name"
}

cmd_render() {
	local lines name mode up port kind sni
	lines="$(entry "$1")" || die "not registered: $1"
	while read -r name mode up port kind sni; do
		case "$mode" in
		stream) render_stream "$port" ;;
		rpc) render_rpc "$name" tls ;;
		*) render_http "$name" "$kind" "$up" "$sni" tls ;;
		esac
	done <<<"$lines"
}

# The job lives outside the edge journal. Keep its previous contents until
# reload succeeds. A job that starts during set waits on the operation lock.
recover_set() {
	"${BRINGUP_INSPECT_BIN:-bringup-inspect}" edge-state recover "$nginx_dir"
	if [ -n "$cron_stage" ]; then
		if [ "$cron_installed" = 1 ]; then
			if [ -f "$cron_stage/previous" ]; then
				mv -T "$cron_stage/previous" "$cron_dir/edge-rpc-health"
			else
				rm -f -- "$cron_dir/edge-rpc-health"
			fi
		fi
		rm -rf -- "${cron_stage:?}"
	fi
}

# cmd_set <env-file> [--render-only]: registers the served set of the env file.
cmd_set() {
	edge_recover
	local env="$1" only="${2:-}" key name mode port map lines="" rpc_name users
	[ -z "$only" ] || [ "$only" = --render-only ] || {
		usage >&2
		exit 2
	}
	[ -r "$env" ] || die "env file unreadable: $env"
	# shellcheck disable=SC1090
	. "$env"
	load_old_tx "${3:-$state}"
	[ -n "${EDGE_APP:-}" ] || die "$env does not set EDGE_APP, the map file"
	case "$EDGE_APP" in
	/*) map="$EDGE_APP" ;;
	*) map="$(dirname -- "$env")/$EDGE_APP" ;;
	esac
	[ -r "$map" ] || die "map file unreadable: $map"
	lines="$(read_map "$map")" || exit 1
	[ -z "$lines" ] || lines+=$'\n'
	while read -r name _; do
		[ -n "$name" ] || continue
		claimed_elsewhere "$name" && die "refuse $name: a site this script did not render serves it"
	done <<<"$lines"
	rpc_name="${EDGE_RPC_NAME:-rpc.paxeer.network}"
	if [ -n "${EDGE_RPC_POOL:-}" ]; then
		[[ "$rpc_name" =~ $dns_re ]] || die "not a DNS name: $rpc_name"
		for key in $EDGE_RPC_POOL; do
			[[ "$key" =~ $dns_re ]] || die "not a DNS name in EDGE_RPC_POOL: $key"
		done
		awk -v n="$rpc_name" '$1 == n {f = 1} END {exit !f}' <<<"$lines" && die "refuse $rpc_name: the map file names it too"
		claimed_elsewhere "$rpc_name" && die "refuse $rpc_name: a site this script did not render serves it"
		lines+="$rpc_name rpc - 443 rpc -"$'\n'
	else
		echo "edge: skipped $rpc_name: EDGE_RPC_POOL is not set" >&2
	fi
	if [ -z "$only" ] && grep -q ' stream ' <<<"$lines"; then
		stream_module_loaded || die "refuse the stream names: the nginx stream module is not loaded (package libnginx-mod-stream)"
		for port in $(awk '$2 == "stream" {print $4}' <<<"$lines" | sort -un); do
			users="$(unrendered_listeners "$port" | paste -sd, -)"
			[ -z "$users" ] || die "refuse port=$port: sites this script did not render listen on it: $users"
		done
	fi
	mkdir -p "$state" "$webroot" "$nginx_dir/sites-available" "$nginx_dir/sites-enabled"
	touch "$manifest"
	if [ -z "$only" ]; then
		snapshot
		# A failed renderer can exit before edge-reload gets to roll back.
		cron_stage=
		cron_installed=0
		trap recover_set EXIT
	fi
	if [ -n "${EDGE_RPC_POOL:-}" ]; then
		tr ' ' '\n' <<<"$EDGE_RPC_POOL" | awk 'NF && !seen[$0]++' >"$rpc_pool"
		touch "$rpc_down"
		grep -xF -f "$rpc_pool" "$rpc_down" >"$rpc_down.new" || true
		mv "$rpc_down.new" "$rpc_down"
	fi
	awk 'NR == FNR {if (NF) set[$1] = 1; next} !($1 in set)' <(printf '%s' "$lines") "$manifest" >"$manifest.new"
	printf '%s' "$lines" >>"$manifest.new"
	sort -o "$manifest.new" "$manifest.new"
	mv "$manifest.new" "$manifest"
	while read -r name mode _; do
		[ "$mode" = stream ] || continue
		rm -f -- "$nginx_dir/sites-enabled/$name.conf" "$nginx_dir/sites-available/$name.conf"
	done <<<"$lines"
	write_all
	printf '%s' "$EDGE_RPC_OLD_TX" >"$state/rpc-old-tx.new"
	mv -T "$state/rpc-old-tx.new" "$state/rpc-old-tx"
	if [ -z "$only" ]; then
		cp -- "${BASH_SOURCE[0]}" "$state/edge.sh.new"
		chmod 0755 "$state/edge.sh.new"
		mv "$state/edge.sh.new" "$state/edge.sh"
		if [ -s "$rpc_pool" ]; then
			# Sync copies this entry to other hosts. Each job reads its own
			# choice after taking the operation lock.
			mkdir -p "$cron_dir"
			cron_stage="$(mktemp -d "$cron_dir/.edge-cron.XXXXXX")"
			if [ -e "$cron_dir/edge-rpc-health" ]; then
				cp -p -- "$cron_dir/edge-rpc-health" "$cron_stage/previous"
			fi
			printf '%s\n* * * * * root EDGE_LOCAL=1 EDGE_NGINX_DIR=%q EDGE_CERT_DIR=%q EDGE_RESOLVER=%q EDGE_WEBROOT=%q EDGE_RPC_MAX_LAG=%q BRINGUP_INSPECT_BIN=%q %q rpc-health >/dev/null 2>&1\n' \
				"$marker" "$nginx_dir" "$cert_dir" "$resolver" "$webroot" \
				"${EDGE_RPC_MAX_LAG:-3}" "${BRINGUP_INSPECT_BIN:-bringup-inspect}" \
				"$state/edge.sh" >"$cron_stage/job"
			chmod 0644 "$cron_stage/job"
			mv -T "$cron_stage/job" "$cron_dir/edge-rpc-health"
			cron_installed=1
		fi
		apply
		trap - EXIT
		if [ -n "$cron_stage" ]; then rm -rf -- "${cron_stage:?}"; fi
	fi
	awk 'NF {print "set " $1 " mode=" $5 " upstream=" $3 " sni=" $6 " port=" $4}' <<<"$lines"
}

# cmd_dry_run <env-file>: renders the set of the env file into a scratch root
# and prints each file under the path set writes it to.
cmd_dry_run() {
	local real="$nginx_dir" f
	scratch="$(mktemp -d)"
	trap 'rm -rf -- "${scratch:?}"' EXIT
	nginx_dir="$scratch"
	state="$nginx_dir/edge"
	manifest="$state/manifest"
	rpc_pool="$state/rpc-pool"
	rpc_down="$state/rpc-down"
	rpc_streaks="$state/rpc-streaks"
	rpc_report_streaks="$state/rpc-report-streaks"
	stream_root="$nginx_dir/modules-enabled/99-edge-stream.conf"
	cmd_set "$1" --render-only "$real/edge" >/dev/null
	while IFS= read -r f; do
		echo "# $real${f#"$scratch"}"
		sed "s#$scratch#$real#g" "$f"
	done < <(find "$scratch/sites-available" "$scratch/modules-enabled" "$state/stream" -type f -name '*.conf' | sort)
}

# cmd_rpc_health: samples every member in parallel, then applies hysteresis and
# the floor from one same-pass head. Report-only keeps its streaks separate.
cmd_rpc_health() {
	local report_only="${EDGE_RPC_REPORT_ONLY:-}" host hex height top=-1 first=-1 site name moved=0
	# The EXIT trap can run after this function's locals have gone out of scope.
	local max_lag="${EDGE_RPC_MAX_LAG:-3}" index count=0
	local streak_file desired_down_text ordered_candidates
	local up_count=0 max_removals=0 pool_count=0 distance bad good lag
	local current_down=0 remove_count=0 restore_count=0
	local -a hosts=() pids=() remove_order=() up_order=()
	declare -A heights=() valid=() down_members=() bad_streak=() good_streak=()
	declare -A desired_down=() floor_keep=()
	if [ "$report_only" != 1 ]; then edge_recover; fi
	load_old_tx "$state"
	[ -s "$rpc_pool" ] || die "no RPC pool registered ($rpc_pool)"
	[[ "$max_lag" =~ ^[0-9]+$ ]] || die "EDGE_RPC_MAX_LAG is not a block count: $max_lag"
	if [ "$report_only" = 1 ]; then
		streak_file="$rpc_report_streaks"
	else
		streak_file="$rpc_streaks"
	fi
	[ -r "$streak_file" ] && while read -r host bad good; do
		[ -n "$host" ] || continue
		bad_streak[$host]="${bad:-0}"
		good_streak[$host]="${good:-0}"
	done <"$streak_file"
	[ -r "$rpc_down" ] && while read -r host; do
		[ -n "$host" ] || continue
		down_members[$host]=1
	done <"$rpc_down"

	# Start every request before waiting for any result, so a slow member does
	# not delay the head calculation for the rest of the pool.
	sample_dir="$(mktemp -d "${TMPDIR:-/tmp}/edge-rpc-health.XXXXXX")"
	trap 'rm -rf -- "$sample_dir"' EXIT
	while read -r host; do
		[ -n "$host" ] || continue
		hosts[count]="$host"
		(
			curl -fsS -m 5 -H 'content-type: application/json' \
				--data '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}' \
				"https://$host" 2>/dev/null >"$sample_dir/$count"
		) &
		pids[count]=$!
		count=$((count + 1))
	done <"$rpc_pool"
	for ((index = 0; index < count; index++)); do
		wait "${pids[$index]}" || true
		host="${hosts[$index]}"
		hex="$(jq -r '.result // empty' <"$sample_dir/$index" 2>/dev/null || true)"
		[[ "$hex" =~ ^0x[0-9a-fA-F]{1,15}$ ]] || continue
		height=$((hex))
		heights[$host]=$height
		valid[$host]=1
		if [ "$height" -gt "$first" ]; then
			top=$first
			first=$height
		elif [ "$height" -gt "$top" ]; then
			top=$height
		fi
	done
	[ "$top" -ge 0 ] || top=$first
	[ "$top" -ge 0 ] || die "no pool member answered eth_blockNumber; the pool stays as it is"
	while read -r host; do
		[ -n "$host" ] || continue
		pool_count=$((pool_count + 1))
		current_down=0
		[ -n "${down_members[$host]:-}" ] && current_down=1
		bad="${bad_streak[$host]:-0}"
		good="${good_streak[$host]:-0}"
		if [ -n "${valid[$host]:-}" ]; then
			lag=$((top - heights[$host]))
		else
			lag=$((max_lag + 1))
		fi
		if [ "$lag" -gt "$max_lag" ]; then
			if [ "$current_down" -eq 0 ]; then bad=$((bad + 1)); fi
			good=0
		else
			bad=0
			if [ "$current_down" -eq 1 ]; then good=$((good + 1)); else good=0; fi
		fi
		bad_streak[$host]="$bad"
		good_streak[$host]="$good"
		if [ "$current_down" -eq 0 ]; then
			up_count=$((up_count + 1))
			distance="$lag"
			[ -n "${valid[$host]:-}" ] || distance=999999999999999999
			up_order+=("$host $distance")
			if [ "$bad" -ge 2 ]; then
				remove_order+=("$host $distance")
			fi
		else
			if [ "$good" -ge 2 ]; then
				desired_down[$host]=0
				restore_count=$((restore_count + 1))
			else
				desired_down[$host]=1
			fi
		fi
	done <"$rpc_pool"
	max_removals=$((up_count - 8))
	if [ "$max_removals" -lt 0 ]; then max_removals=0; fi
	while read -r host distance; do
		[ -n "$host" ] || continue
		floor_keep[$host]=1
	done < <(printf '%s\n' "${up_order[@]}" | sort -k2,2n | head -n 8)
	ordered_candidates="$(for candidate in "${remove_order[@]}"; do
		read -r host distance <<<"$candidate"
		[ -n "${floor_keep[$host]:-}" ] || printf '%s %s\n' "$host" "$distance"
	done | sort -k2,2nr)"
	remove_count=0
	while read -r host distance; do
		[ -n "$host" ] || continue
		[ "$remove_count" -lt "$max_removals" ] || break
		desired_down[$host]=1
		remove_count=$((remove_count + 1))
	done <<<"$ordered_candidates"

	# Persist only pool members, in source order, so repeated passes have stable
	# streaks while report-only remains isolated from the live state.
	: >"$streak_file.new"
	while read -r host; do
		[ -n "$host" ] || continue
		printf '%s %s %s\n' "$host" "${bad_streak[$host]:-0}" "${good_streak[$host]:-0}" >>"$streak_file.new"
	done <"$rpc_pool"
	mv "$streak_file.new" "$streak_file"
	desired_down_text=""
	while read -r host; do
		[ -n "$host" ] || continue
		[ "${desired_down[$host]:-0}" = 1 ] && desired_down_text+="$host"$'\n'
	done <"$rpc_pool"
	if [ "$report_only" = 1 ]; then
		while read -r host; do
			[ -n "$host" ] || continue
			if [ -z "${down_members[$host]:-}" ] && [ "${desired_down[$host]:-0}" = 1 ]; then
				echo "WOULD_REMOVE $host"
			elif [ -n "${down_members[$host]:-}" ] && [ "${desired_down[$host]:-0}" != 1 ]; then
				echo "WOULD_RESTORE $host"
			fi
		done <"$rpc_pool"
		echo "rpc report-only: $((up_count - remove_count + restore_count)) up, $((pool_count - up_count + remove_count - restore_count)) down, top $top"
	else
		touch "$rpc_down"
		if [ "$EDGE_RPC_OLD_TX" = 1 ]; then
			name="$(awk '$2 == "rpc" {print $1; exit}' "$manifest")"
			site="$nginx_dir/sites-available/$name.conf"
			if [ -n "$name" ] && grep -q '^log_format edge_rpc_door ' "$site"; then
				rpc_answer_file="$sample_dir/addresses"
				rpc_addresses >"$rpc_answer_file"
				if rpc_moved "$site"; then moved=1; fi
			fi
		fi
		if [ "$moved" = 0 ] && printf '%s' "$desired_down_text" | cmp -s - "$rpc_down"; then
			echo "rpc pool unchanged: $((up_count - remove_count + restore_count)) up, $((pool_count - up_count + remove_count - restore_count)) down, top $top"
		else
			snapshot
			trap '"${BRINGUP_INSPECT_BIN:-bringup-inspect}" edge-state recover "$nginx_dir"; rm -rf -- "${sample_dir:?}"' EXIT
			printf '%s' "$desired_down_text" >"$rpc_down"
			write_all
			apply
			echo "rpc pool changed: $((up_count - remove_count + restore_count)) up, $((pool_count - up_count + remove_count - restore_count)) down, top $top"
		fi
	fi
	rm -rf -- "$sample_dir"
	trap - EXIT
}

cmd_rerender() {
	if [ "${1:-}" = --imported ] || [ "${1:-}" = --locked ]; then
		[ -e /proc/$$/fd/8 ] && [ /proc/$$/fd/8 -ef "$nginx_dir/.edge-operation.lock" ] || die "rerender requires the inherited mutation lock"
		flock -x 8
		if [ "$1" = --locked ]; then "${BRINGUP_INSPECT_BIN:-bringup-inspect}" edge-state recover "$nginx_dir"; fi
	fi
	if [ "${1:-}" != --imported ] && [ "${1:-}" != --locked ]; then edge_recover; fi
	load_old_tx "$state"
	[ -r "$manifest" ] || die "no manifest at $manifest"
	if [ "${1:-}" != --imported ]; then snapshot; fi
	if [ "${1:-}" = --reconcile ]; then
		"${BRINGUP_INSPECT_BIN:-bringup-inspect}" edge-state reconcile "$nginx_dir"
	fi
	write_all
	apply
	echo "rerendered $(wc -l <"$manifest") names"
}

sub="${1:-}"
check_old_tx
case "$sub:$#" in
add:5 | register:3) ;;
remove:2 | render:2) ;;
render:3)
	[ "$2" = --dry-run ] || {
		usage >&2
		exit 2
	}
	cmd_dry_run "$3"
	exit 0
	;;
list:1) ;;
set:2 | set:3 | rpc-health:1 | rerender:1 | rerender:2)
	shift
	case "$sub" in
	set) cmd_set "$@" ;;
	rpc-health) cmd_rpc_health ;;
	rerender)
		[ "$#" -eq 0 ] || { [ "$#" -eq 1 ] && { [ "$1" = --reconcile ] || [ "$1" = --imported ] || [ "$1" = --locked ]; }; } || exit 2
		cmd_rerender "$@" ;;
	esac
	exit 0
	;;
-h:* | --help:*)
	usage
	exit 0
	;;
*)
	usage >&2
	exit 2
	;;
esac

if ! on_edge; then
	exec timeout 15m ssh -o BatchMode=yes -- "$EDGE_HOST" "EDGE_LOCAL=1 bash -s -- $(printf '%q ' "$@")" <"${BASH_SOURCE[0]}"
fi

edge_recover
load_old_tx "$state"
shift
case "$sub" in
add) edge_add "$@" ;;
register)
	up="$2"
	[[ "$up" == *:* ]] || up="$up:443"
	edge_add "$1" railway "$up" -
	;;
remove) edge_remove "$1" ;;
render) cmd_render "$1" ;;
list) [ ! -r "$manifest" ] || cat "$manifest" ;;
esac
