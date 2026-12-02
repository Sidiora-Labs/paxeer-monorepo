#!/bin/sh
set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
repo_root=$(CDPATH= cd -- "$script_dir/../../.." && pwd)
template="$script_dir/nginx.conf"
renderer="$repo_root/docker/wallet-pwa/render-nginx.cjs"
work=$(mktemp -d)
node_pid=''
nginx_pid=''
second_nginx_pid=''
failures=0

shutdown() {
  trap - EXIT INT TERM
  for child in "$nginx_pid" "$second_nginx_pid" "$node_pid"; do
    if [ -n "$child" ]; then
      kill -TERM "$child" 2>/dev/null || true
      wait "$child" 2>/dev/null || true
    fi
  done
  rm -rf "$work"
}
trap shutdown EXIT
trap 'exit 1' INT TERM

case "${1:-}" in
  '') served_required=0 ;;
  --served) served_required=1 ;;
  *) echo 'Usage: edge-paths.test.sh [--served]' >&2; exit 1 ;;
esac
[ "$#" -le 1 ] || exit 1

run_check() {
  if "$1"; then
    printf '%s: ok\n' "$1"
  else
    printf '%s: FAIL\n' "$1"
    failures=1
  fi
}

edge_template_keeps_one_listener_line_and_one_upstream_line() {
  [ "$(grep -Ec '^[[:space:]]*listen[[:space:]]' "$template")" -eq 1 ] || return 1
  [ "$(grep -Ec '^[[:space:]]*server[[:space:]]+127[.]0[.]0[.]1:' "$template")" -eq 1 ] || return 1
  [ "$(grep -Ec '^[[:space:]]*listen 3001;$' "$template")" -eq 1 ] || return 1
  [ "$(grep -Ec '^[[:space:]]*server 127[.]0[.]0[.]1:3000;$' "$template")" -eq 1 ] || return 1
  rendered_app_port=$(PORT=8080 node "$renderer" "$template" "$work/template.conf") || return 1
  [ "$rendered_app_port" = 3000 ] || return 1
  grep -Eq '^[[:space:]]*listen 8080;$' "$work/template.conf" || return 1
  grep -Eq '^[[:space:]]*server 127[.]0[.]0[.]1:3000;$' "$work/template.conf"
}

render_served_config() {
  public_port=$1
  config_dir="$work/nginx-$public_port"
  mkdir -p "$config_dir" || return 1
  app_port=$(PORT="$public_port" node "$renderer" "$template" "$config_dir/rendered.conf") || return 1
  node - "$config_dir/rendered.conf" "$config_dir/nginx.conf" "$config_dir" <<'NODE'
const { readFileSync, writeFileSync } = require('node:fs');
const [input, output, prefix] = process.argv.slice(2);
writeFileSync(output, readFileSync(input, 'utf8').replaceAll('/tmp/nginx', prefix));
NODE
  [ "$?" -eq 0 ] || return 1
  TRUSTED_EDGE_CIDRS='' sh "$script_dir/render-edge-trust.sh" "$config_dir/edge-trust.conf" || return 1
  printf 'proxy_set_header x-paxport-proxy-secret "";\n' > "$config_dir/proxy-secret.conf" || return 1
  nginx -e /dev/stderr -t -c "$config_dir/nginx.conf" > "$config_dir/syntax.log" 2>&1 || return 1
}

start_served() {
  # Workers can traverse the temporary parent when the master starts as root.
  chmod 755 "$work" || return 1
  node > "$work/ports" <<'NODE'
const net = require('node:net');
const servers = [net.createServer(), net.createServer()];
Promise.all(servers.map(server => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => resolve(server.address().port));
}))).then(ports => {
  if (ports.some(port => port < 1024 || port === 3000 || port === 3001)) {
    throw new Error('Listener ports must be unprivileged and separate from the application');
  }
  console.log(ports.join(' '));
  servers.forEach(server => server.close());
}).catch(error => { console.error(error); process.exit(1); });
NODE
  [ "$?" -eq 0 ] || return 1
  read -r first_port second_port < "$work/ports" || return 1
  [ "$first_port" != "$second_port" ] || return 1
  render_served_config "$first_port" || return 1
  render_served_config "$second_port" || return 1
  node - "$app_port" "$work/app.ready" > "$work/app.log" 2>&1 <<'NODE' &
const http = require('node:http');
const { writeFileSync } = require('node:fs');
const [port, ready] = process.argv.slice(2);
http.createServer((request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/plain' });
  response.end(request.url);
}).listen(Number(port), '127.0.0.1', () => writeFileSync(ready, 'ready'));
NODE
  node_pid=$!
  attempt=0
  while [ ! -f "$work/app.ready" ]; do
    kill -0 "$node_pid" 2>/dev/null || return 1
    attempt=$((attempt + 1))
    [ "$attempt" -lt 100 ] || return 1
    sleep 0.05
  done
  nginx -e /dev/stderr -c "$work/nginx-$first_port/nginx.conf" -g 'daemon off;' > "$work/nginx-first.log" 2>&1 &
  nginx_pid=$!
  nginx -e /dev/stderr -c "$work/nginx-$second_port/nginx.conf" -g 'daemon off;' > "$work/nginx-second.log" 2>&1 &
  second_nginx_pid=$!
  for listener in "$first_port" "$second_port"; do
    attempt=0
    until curl --noproxy '*' -sS --max-time 1 -o /dev/null "http://127.0.0.1:$listener/wallet/" 2>/dev/null; do
      kill -0 "$nginx_pid" 2>/dev/null || return 1
      kill -0 "$second_nginx_pid" 2>/dev/null || return 1
      attempt=$((attempt + 1))
      [ "$attempt" -lt 100 ] || return 1
      sleep 0.05
    done
  done
}

request() {
  status=$(curl --noproxy '*' --path-as-is -sS --max-time 5 \
    -D "$work/headers" -o "$work/body" -w '%{http_code}' \
    "http://127.0.0.1:$1$2") || return 1
  location=$(awk 'tolower($1) == "location:" { sub(/\r$/, ""); print $2 }' "$work/headers") || return 1
}

expect_redirect() {
  request "$1" "$2" || return 1
  [ "$status" = 302 ] || return 1
  [ "$location" = "$3" ]
}

expect_forwarded() {
  request "$first_port" "$1" || return 1
  [ "$status" = 200 ] || return 1
  [ -z "$location" ] || return 1
  printf '%s' "$2" > "$work/expected" || return 1
  cmp "$work/expected" "$work/body"
}

edge_bare_path_redirects_to_the_wallet_path() {
  expect_redirect "$first_port" / /wallet/
}

edge_bare_callback_redirects_under_the_wallet_path_with_its_query() {
  for callback in /auth/callback /auth/callback/; do
    expect_redirect "$first_port" "$callback?code=a1&state=b2" '/wallet/auth/callback/?code=a1&state=b2' || return 1
    expect_redirect "$first_port" "$callback" /wallet/auth/callback/ || return 1
  done
}

edge_redirect_location_is_a_path_for_every_port() {
  for listener in "$first_port" "$second_port"; do
    for redirect_path in / /auth/callback /auth/callback/ '/auth/callback?code=a1&state=b2' '/auth/callback/?code=a1&state=b2'; do
      request "$listener" "$redirect_path" || return 1
      [ "$status" = 302 ] || return 1
      case "$location" in
        *:*|//*) return 1 ;;
        /*) ;;
        *) return 1 ;;
      esac
    done
  done
}

edge_health_paths_reach_the_application_with_a_closing_slash() {
  for health_path in /wallet/api/health /wallet/api/health/live; do
    expect_forwarded "$health_path" "$health_path/" || return 1
    expect_forwarded "$health_path?mode=liveness" "$health_path/?mode=liveness" || return 1
  done
}

edge_other_paths_pass_unchanged() {
  for path in /wallet/ /wallet/api/health/live/ '/outside?code=a1&state=b2' \
    '/auth/callback/other?code=a1&state=b2' '/wallet/api/health/other?mode=liveness'; do
    expect_forwarded "$path" "$path" || return 1
  done
}

if command -v nginx >/dev/null 2>&1 && command -v curl >/dev/null 2>&1; then
  served_ready=0
  if start_served; then
    served_ready=1
  else
    for diagnostic in "$work"/*.log "$work"/nginx-*/syntax.log; do
      [ ! -f "$diagnostic" ] || cat "$diagnostic" >&2
    done
  fi
  for check in edge_bare_path_redirects_to_the_wallet_path \
    edge_bare_callback_redirects_under_the_wallet_path_with_its_query \
    edge_redirect_location_is_a_path_for_every_port \
    edge_health_paths_reach_the_application_with_a_closing_slash \
    edge_other_paths_pass_unchanged; do
    if [ "$served_ready" -eq 1 ]; then
      run_check "$check"
    else
      printf '%s: FAIL\n' "$check"
      failures=1
    fi
  done
elif [ "$served_required" -eq 1 ]; then
  echo 'FAIL: served checks require nginx and curl' >&2
  failures=1
else
  echo 'Served checks omitted: nginx or curl is missing'
fi
run_check edge_template_keeps_one_listener_line_and_one_upstream_line
exit "$failures"
