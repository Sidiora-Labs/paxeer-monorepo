#!/bin/sh
#
# mix-in-builder.sh
#
# One recipe for every mix command this repository runs against
# services/explorer/backend. The explorer gates, the lint scripts and every task that
# compiles, formats or tests the backend go through this script, so there is a
# single place to change when the toolchain moves.
#
# The database is disposable on purpose: a second `mix test` run against a
# database an earlier run already migrated trips an upstream migration-cache
# defect, so every invocation gets its own sidecar unless --reuse-db asks for
# the previous one back.
#
# Exit codes: the mix exit code; 1 when the runtime, the image or a mount does
# not resolve; 130, 143 or 129 when interrupted, terminated or hung up.

set -eu

readonly DEFAULT_IMAGE='explorer-elixir-builder:v10.2.6'
readonly DATABASE_IMAGE='postgres:16'
readonly REDIS_IMAGE='redis:7.4-alpine'
readonly CONTAINER_WORKDIR='/app'
readonly MIX_HOME_IN_IMAGE='/opt/mix'
readonly DATABASE_READY_ATTEMPTS=60
# The label that carries the digest of the inputs an image was built from.
readonly IMAGE_INPUT_LABEL='mix-in-builder.inputs'
# The loopback name apps/explorer/config/test.exs connects to. The sidecar and
# the mix container share one network namespace, so the readiness probe and the
# application reach the database the same way.
readonly DATABASE_PROBE_HOST='localhost'

# Runs inside the builder container. The block_scout_web test helper starts
# Wallaby unconditionally, so a run that reaches that application needs the
# headless browser driver before mix does anything.
CONTAINER_SCRIPT=$(
  cat <<'CONTAINER_SCRIPT_END'
set -e
for compiler in solc vyper; do
  store="/opt/explorer-compilers/${compiler}_compilers"
  [ -d "$store" ] || { echo "Missing compiler store: $compiler" >&2; exit 1; }
  directory="apps/explorer/priv/${compiler}_compilers"
  mkdir -p "$directory"
  ln -sfn "$store" "$directory/bundled"
done

failed_tests_recorded() {
  elixir -e '
    {paths, 0} = System.cmd("find", [System.fetch_env!("MIX_BUILD_PATH"),
      "-type", "f", "-name", ".mix_test_failures", "-newer", hd(System.argv()), "-print0"])

    failed? =
      paths
      |> String.split(<<0>>, trim: true)
      |> Enum.any?(fn path ->
        case ExUnit.Filters.failure_info(path) do
          {_files, test_ids} -> MapSet.size(test_ids) > 0
          :all -> false
        end
      end)

    System.halt(if failed?, do: 0, else: 1)
  ' "$1"
}

run_mix_with_retry() {
  if [ "${MIX_IN_BUILDER_RETRY_FAILED:-0}" != '1' ]; then
    exec mix "$@"
  fi

  failure_marker=$(mktemp)
  mix_status=0
  mix "$@" || mix_status=$?
  if [ "$mix_status" -ne 0 ] && failed_tests_recorded "$failure_marker"; then
    rm -f "$failure_marker"
    echo 'mix-in-builder: retrying failed tests once with mix test --failed' >&2
    shift
    exec mix test --failed "$@"
  fi

  rm -f "$failure_marker"
  return "$mix_status"
}

compiler_binaries_available() {
  command -v node >/dev/null 2>&1 &&
    node -e "require.resolve('solc', {paths: ['./apps/explorer/priv']})" >/dev/null 2>&1 &&
    command -v vyper >/dev/null 2>&1
}
if [ "${1:-}" = 'test' ] && ! compiler_binaries_available; then
  echo 'mix-in-builder: required compiler tools are unavailable' >&2
  exit 1
fi
if [ "${MIX_IN_BUILDER_BROWSER_DRIVER:-0}" = "1" ] && ! command -v chromedriver >/dev/null 2>&1; then
  apk add --no-cache chromium-chromedriver >&2
fi
if [ "${MIX_IN_BUILDER_WEB_ASSETS:-0}" = "1" ]; then
  build-web-assets
fi
if [ "${1:-}" = 'test' ]; then
  mix ecto.create --quiet
  mix ecto.migrate
fi
run_mix_with_retry "$@"
CONTAINER_SCRIPT_END
)
readonly CONTAINER_SCRIPT

script_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)
repo_root=$(CDPATH='' cd -- "$script_dir/../../../.." && pwd -P)
backend_dir=$repo_root/services/explorer/backend
dockerfile=$repo_root/docker/explorer-elixir-builder/Dockerfile

image=${MIX_IN_BUILDER_IMAGE:-$DEFAULT_IMAGE}
mix_env=${MIX_ENV:-test}
build_path=${MIX_BUILD_PATH:-/build}
chain_type=${CHAIN_TYPE:-paxeer_x}
jsonrpc_variant=${ETHEREUM_JSONRPC_VARIANT:-paxeer_x}
chain_id=${CHAIN_ID:-125}
pguser=${PGUSER:-postgres}
pgpassword=${PGPASSWORD:-postgres}

reuse_db=0
check_only=0
retry_failed=0
sidecar_started=0
database_container=''
redis_container=''
database_group_suffix=''

log() {
  printf 'mix-in-builder: %s\n' "$*" >&2
}

die() {
  log "$*"
  exit 1
}

usage() {
  cat >&2 <<'USAGE'
Usage: services/explorer/deploy/tools/mix-in-builder.sh [options] <mix args>

Runs mix against services/explorer/backend inside the pinned Elixir builder
image, with disposable PostgreSQL and Redis sidecars and a named build volume.

  services/explorer/deploy/tools/mix-in-builder.sh compile
  services/explorer/deploy/tools/mix-in-builder.sh format --check-formatted
  services/explorer/deploy/tools/mix-in-builder.sh test apps/explorer/test/explorer

Options come before the mix arguments; -- ends them.

  --reuse-db      reuse the PostgreSQL and Redis sidecars a previous --reuse-db
                  invocation left running, and leave it running at exit, so a
                  suite can be run twice against one database
  --retry-failed  test only: retry recorded failed tests once with mix test
                  --failed and the original arguments in the same container
                  and database; return the retry exit code
  --image <ref>   builder image reference to run instead of the default
  --check         resolve the container runtime, the builder image and the
                  mounts, print the command that would run, and exit without
                  starting anything
  -h, --help      print this usage

Environment

  MIX_ENV                        defaults to test
  MIX_BUILD_PATH                 defaults to /build, where the named volume
                                 holding compiled artefacts is mounted, so a
                                 rerun does not recompile dependencies
  MIX_BUILD_VOLUME               name of that volume; the default is derived
                                 from the backend path, so two working trees
                                 never share one build
  CHAIN_TYPE                     defaults to paxeer_x
  ETHEREUM_JSONRPC_VARIANT       defaults to paxeer_x
  PGUSER, PGPASSWORD             default to postgres, the credentials
                                 apps/explorer/config/test.exs expects
  MIX_IN_BUILDER_IMAGE           same as --image
  MIX_IN_BUILDER_BROWSER_DRIVER  1 installs the headless browser driver, 0
                                 never installs it; unset lets the script
                                 decide from the mix arguments
USAGE
}

# Print an argument list the way a shell would accept it back, with the
# database password replaced: the command is printed on every run, and a caller
# who supplies a real password should not find it in a captured log.
print_command() {
  for argument in "$@"; do
    case $argument in
      PGPASSWORD=*) argument='PGPASSWORD=<redacted>' ;;
    esac
    case $argument in
      '' | *[!A-Za-z0-9_@%+=:,./-]*)
        printf " '%s'" "$(printf '%s' "$argument" | sed "s/'/'\\\\''/g")"
        ;;
      *)
        printf ' %s' "$argument"
        ;;
    esac
  done
  printf '\n'
}

tree_digest() {
  printf '%s' "$backend_dir" | cksum | cut -d ' ' -f 1
}

# One build volume per working tree: the basename keeps the name readable, the
# checksum of the absolute path keeps two trees with the same basename apart.
default_build_volume() {
  printf 'explorer-mix-build-%s-%s' \
    "$(printf '%s' "${repo_root##*/}" | tr -c 'A-Za-z0-9_.-' '-')" \
    "$(tree_digest)"
}

database_container_name() {
  if [ "$reuse_db" -eq 1 ]; then
    printf 'explorer-mix-db-%s%s' "$(tree_digest)" "${database_group_suffix:-}"
  else
    printf 'explorer-mix-db-%s-%s%s' "$(tree_digest)" "$$" "${database_group_suffix:-}"
  fi
}

web_assets_needed() {
  [ "${1:-}" = 'test' ] || return 1
  shift
  path_arguments=0
  for argument in "$@"; do
    case $argument in
      *block_scout_web*) return 0 ;;
      apps/* | test/* | *_test.exs | *_test.exs:*) path_arguments=$((path_arguments + 1)) ;;
    esac
  done
  [ "$path_arguments" -eq 0 ]
}

browser_driver_needed() {
  case ${MIX_IN_BUILDER_BROWSER_DRIVER:-} in
    1) return 0 ;;
    0) return 1 ;;
  esac

  [ "$#" -gt 0 ] || return 1
  [ "$1" = 'test' ] || return 1
  shift

  path_arguments=0
  for argument in "$@"; do
    case $argument in
      *block_scout_web*) return 0 ;;
      apps/* | test/* | *_test.exs | *_test.exs:*) path_arguments=$((path_arguments + 1)) ;;
    esac
  done

  # No path narrows the run, so it reaches every application in the umbrella.
  [ "$path_arguments" -eq 0 ]
}

remove_sidecar() {
  if [ "$sidecar_started" -eq 1 ] && [ "$reuse_db" -eq 0 ] && [ -n "$database_container" ]; then
    sidecar_started=0
    docker rm --force --volumes "$redis_container" >/dev/null 2>&1 || true
    docker rm --force --volumes "$database_container" >/dev/null 2>&1 || true
  fi
}

ensure_runtime() {
  command -v docker >/dev/null 2>&1 || die 'docker is not on PATH'
  docker version --format '{{.Server.Version}}' >/dev/null 2>&1 ||
    die 'the container runtime is not answering'
}

ensure_mounts() {
  for mount in apps config rel mix.exs mix.lock README.md .formatter.exs .credo.exs; do
    [ -e "$backend_dir/$mount" ] || die "mount source $backend_dir/$mount does not exist"
  done
  if [ -n "$emitter" ]; then
    [ -f "$repo_root/$emitter" ] || die "mount source $repo_root/$emitter is not a file"
  fi
  [ -d "$repo_root/precompiles" ] || die "mount source $repo_root/precompiles is not a directory"
}

# Everything the builder image is built from. The digest goes on the image as a
# label, so a later run can tell a current image from one built before the lock
# file, an application manifest or the Dockerfile moved.
image_input_digest() {
  command -v sha256sum >/dev/null 2>&1 || die 'sha256sum is not on PATH'

  {
    for input in "$repo_root"/docker/explorer-elixir-builder/*; do
      printf '%s\n' "${input#"$repo_root"/}"
      cat "$input"
    done
    cat "$backend_dir/mix.exs" "$backend_dir/mix.lock"
    for manifest in "$backend_dir"/apps/*/mix.exs; do
      printf '%s\n' "${manifest#"$backend_dir"/}"
      cat "$manifest"
    done
  } | sha256sum | cut -d ' ' -f 1
}

# absent, current, stale or unlabelled. An unlabelled image was built by
# something other than this script - a published image named with --image, for
# instance - so the script says what it cannot tell instead of building over it.
image_state() {
  if ! docker image inspect "$image" >/dev/null 2>&1; then
    printf 'absent'
    return 0
  fi

  recorded=$(docker image inspect --format "{{index .Config.Labels \"$IMAGE_INPUT_LABEL\"}}" "$image" 2>/dev/null || true)
  case $recorded in
    '' | '<no value>') printf 'unlabelled' ;;
    "$(image_input_digest)") printf 'current' ;;
    *) printf 'stale' ;;
  esac
}

ensure_image() {
  case $(image_state) in
    current)
      return 0
      ;;
    unlabelled)
      log "the builder image $image carries no input digest, so this run cannot tell whether it matches the current Dockerfile, lock file and application manifests"
      return 0
      ;;
    absent)
      [ -f "$dockerfile" ] || die "the builder image $image is absent and $dockerfile does not exist"
      log "the builder image $image is absent, building it from ${dockerfile#"$repo_root"/}"
      ;;
    stale)
      [ -f "$dockerfile" ] || die "the builder image $image was built from other inputs and $dockerfile does not exist"
      log "the builder image $image was built from other inputs, rebuilding it from ${dockerfile#"$repo_root"/}"
      ;;
  esac

  docker build \
    --file "$dockerfile" \
    --tag "$image" \
    --label "$IMAGE_INPUT_LABEL=$(image_input_digest)" \
    "$repo_root" >&2
}

# The database is ready once it accepts a connection over the transport the mix
# container uses. A socket probe is not enough: while it initialises, the
# PostgreSQL image runs a temporary server that answers on its socket and
# accepts nothing over the network.
wait_for_database() {
  attempt=0
  until docker exec "$database_container" \
    pg_isready --quiet --host "$DATABASE_PROBE_HOST" --username "$pguser" >/dev/null 2>&1; do
    attempt=$((attempt + 1))
    if [ "$attempt" -ge "$DATABASE_READY_ATTEMPTS" ]; then
      die "the database sidecar $database_container did not become ready"
    fi
    sleep 1
  done
  log "the database sidecar $database_container is ready"
}

wait_for_redis() {
  attempt=0
  until [ "$(docker exec "$redis_container" redis-cli PING 2>/dev/null)" = 'PONG' ]; do
    attempt=$((attempt + 1))
    if [ "$attempt" -ge "$DATABASE_READY_ATTEMPTS" ]; then
      die "the Redis sidecar $redis_container did not become ready"
    fi
    sleep 1
  done
  log "the Redis sidecar $redis_container is ready"
}

start_sidecar() {
  if [ "$reuse_db" -eq 1 ] && docker container inspect "$database_container" >/dev/null 2>&1; then
    if [ "$(docker container inspect --format '{{.State.Running}}' "$database_container")" != 'true' ]; then
      docker start "$database_container" >/dev/null
    fi
    sidecar_started=1
    log "reusing the database sidecar $database_container"
  else
    docker rm --force --volumes "$database_container" >/dev/null 2>&1 || true
    docker run \
      --detach \
      --name "$database_container" \
      --env POSTGRES_USER="$pguser" \
      --env POSTGRES_PASSWORD="$pgpassword" \
      "$DATABASE_IMAGE" \
      postgres \
      -c fsync=off \
      -c synchronous_commit=off \
      -c full_page_writes=off \
      -c max_connections=200 >/dev/null
    sidecar_started=1
  fi

  wait_for_database

  if [ "$reuse_db" -eq 1 ] && docker container inspect "$redis_container" >/dev/null 2>&1; then
    if [ "$(docker container inspect --format '{{.State.Running}}' "$redis_container")" != 'true' ]; then
      docker start "$redis_container" >/dev/null
    fi
    log "reusing the Redis sidecar $redis_container"
  else
    docker rm --force --volumes "$redis_container" >/dev/null 2>&1 || true
    docker run \
      --detach \
      --name "$redis_container" \
      --network "container:$database_container" \
      "$REDIS_IMAGE" >/dev/null
  fi

  wait_for_redis
}

# Builds the docker invocation around the mix arguments, then either prints it
# or runs it. The mix arguments stay positional the whole way, so a path with a
# space in it survives.
mix_in_container() {
  mode=$1
  shift

  set -- "$image" sh -c "$CONTAINER_SCRIPT" mix-in-builder "$@"
  if [ -n "$emitter" ]; then
    set -- --volume "$repo_root/$emitter:/$emitter:ro" "$@"
  fi

  set -- run \
    --rm \
    --network "container:$database_container" \
    --shm-size 1g \
    --volume "$backend_dir/apps:$CONTAINER_WORKDIR/apps" \
    --volume "$backend_dir/config:$CONTAINER_WORKDIR/config" \
    --volume "$backend_dir/rel:$CONTAINER_WORKDIR/rel" \
    --volume "$backend_dir/mix.exs:$CONTAINER_WORKDIR/mix.exs" \
    --volume "$backend_dir/mix.lock:$CONTAINER_WORKDIR/mix.lock" \
    --volume "$backend_dir/README.md:$CONTAINER_WORKDIR/README.md:ro" \
    --volume "$backend_dir/.formatter.exs:$CONTAINER_WORKDIR/.formatter.exs" \
    --volume "$backend_dir/.credo.exs:$CONTAINER_WORKDIR/.credo.exs" \
    --volume "$repo_root/precompiles:/precompiles:ro" \
    --volume "$repo_root/docker/explorer-elixir-builder/compilers.tsv:/opt/explorer-compilers/compilers.tsv:ro" \
    --volume "$build_volume:$build_path" \
    --env MIX_ENV="$mix_env" \
    --env MIX_BUILD_PATH="$build_path" \
    --env MIX_HOME="$MIX_HOME_IN_IMAGE" \
    --env CHAIN_TYPE="$chain_type" \
    --env ETHEREUM_JSONRPC_VARIANT="$jsonrpc_variant" \
    --env CHAIN_ID="$chain_id" \
    --env PAXEER_PRECOMPILES_DIR=/precompiles \
    --env PGUSER="$pguser" \
    --env PGPASSWORD="$pgpassword" \
    --env ACCOUNT_REDIS_URL=redis://127.0.0.1:6379 \
    --env MIX_IN_BUILDER_BROWSER_DRIVER="$browser_driver" \
    --env MIX_IN_BUILDER_WEB_ASSETS="$web_assets" \
    --env MIX_IN_BUILDER_RETRY_FAILED="$retry_failed" \
    --env BLOCKSCOUT_STATIC_DIR="$build_path/web-assets/$mix_env/static" \
    --workdir "$CONTAINER_WORKDIR" \
    "$@"

  if [ "$mode" = 'print' ]; then
    print_command docker "$@" >&2
    return 0
  fi

  mix_status=0
  docker "$@" || mix_status=$?
  return "$mix_status"
}

run_test_group() (
  set -e
  test_app=$1
  shift
  remaining=$#
  while [ "$remaining" -gt 0 ]; do
    argument=$1
    shift
    case $argument in
      apps/*/*)
        argument_app=${argument#apps/}
        argument_app=${argument_app%%/*}
        if [ "$argument_app" != "$test_app" ]; then
          remaining=$((remaining - 1))
          continue
        fi
        ;;
    esac
    set -- "$@" "$argument"
    remaining=$((remaining - 1))
  done

  database_group_suffix=-$test_app
  run_mix_command "$@"
)

run_test_groups() (
  status=0
  while :; do
    test_app=''
    for argument in "$@"; do
      case $argument in
        apps/*/*)
          test_app=${argument#apps/}
          test_app=${test_app%%/*}
          break
          ;;
      esac
    done
    [ -n "$test_app" ] || break

    set +e
    run_test_group "$test_app" "$@"
    group_status=$?
    set -e
    if [ "$status" -eq 0 ] && [ "$group_status" -ne 0 ]; then
      status=$group_status
    fi

    remaining=$#
    while [ "$remaining" -gt 0 ]; do
      argument=$1
      shift
      case $argument in
        "apps/$test_app/"*) ;;
        *) set -- "$@" "$argument" ;;
      esac
      remaining=$((remaining - 1))
    done
  done
  exit "$status"
)

run_mix_command() {
  build_volume=${MIX_BUILD_VOLUME:-$(default_build_volume)}
  database_container=$(database_container_name)
  redis_container=explorer-mix-redis-${database_container#explorer-mix-db-}

  if browser_driver_needed "$@"; then
    browser_driver=1
  else
    browser_driver=0
  fi

  if web_assets_needed "$@"; then
    web_assets=1
  else
    web_assets=0
  fi

  emitter=''
  if [ "${1:-}" = 'test' ]; then
    emitter=modules/evm/keeper/pricefeed_logs.go
  fi

  ensure_runtime
  ensure_mounts

  if [ "$check_only" -eq 1 ]; then
    case $(image_state) in
      current)
        log "the builder image $image resolves and matches the inputs it was built from"
        ;;
      unlabelled)
        log "the builder image $image resolves but carries no input digest, so this run cannot tell whether it matches the current Dockerfile, lock file and application manifests"
        ;;
      absent)
        [ -f "$dockerfile" ] || die "the builder image $image is absent and $dockerfile does not exist"
        log "the builder image $image is absent, it would be built from ${dockerfile#"$repo_root"/}"
        ;;
      stale)
        [ -f "$dockerfile" ] || die "the builder image $image was built from other inputs and $dockerfile does not exist"
        log "the builder image $image was built from other inputs, it would be rebuilt from ${dockerfile#"$repo_root"/}"
        ;;
    esac
    log "every mount source resolves, build volume $build_volume, sidecar $database_container"
    mix_in_container print "$@"
    exit 0
  fi

  trap remove_sidecar EXIT
  trap 'remove_sidecar; exit 130' INT
  trap 'remove_sidecar; exit 143' TERM
  trap 'remove_sidecar; exit 129' HUP

  ensure_image
  start_sidecar

  mix_in_container print "$@"

  status=0
  mix_in_container run "$@" || status=$?

  remove_sidecar
  exit "$status"
}

while [ "$#" -gt 0 ]; do
  case $1 in
    --reuse-db)
      reuse_db=1
      shift
      ;;
    --retry-failed)
      retry_failed=1
      shift
      ;;
    --image)
      [ "$#" -ge 2 ] || die '--image needs an image reference'
      image=$2
      shift 2
      ;;
    --image=*)
      image=${1#--image=}
      [ -n "$image" ] || die '--image needs an image reference'
      shift
      ;;
    --check)
      check_only=1
      shift
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    --)
      shift
      break
      ;;
    *)
      break
      ;;
  esac
done

[ "$#" -gt 0 ] || [ "$check_only" -eq 1 ] || die 'no mix arguments given; try --help'
[ "$retry_failed" -eq 0 ] || [ "${1:-}" = 'test' ] || die '--retry-failed is only supported for the test command'

first_test_app=''
if [ "${1:-}" = 'test' ]; then
  for argument in "$@"; do
    case $argument in
      apps/*/*)
        test_app=${argument#apps/}
        test_app=${test_app%%/*}
        if [ -z "$first_test_app" ]; then
          first_test_app=$test_app
        elif [ "$test_app" != "$first_test_app" ]; then
          run_test_groups "$@"
          exit $?
        fi
        ;;
    esac
  done
fi

run_mix_command "$@"
