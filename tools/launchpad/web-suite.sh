#!/usr/bin/env bash
# Fast direct runs. Paths are relative to apps/launchpad/web.
set -euo pipefail
umask 077
root=$(cd "$(dirname "$0")/../.." && pwd -P)
out=$(realpath -m "${LPW_OUT:?set LPW_OUT outside the checkout}")
[[ "$out/" != "$root/"* ]] || { echo 'Choose an external LPW_OUT' >&2; exit 2; }
mkdir -p "$out"
report="$out/web-suite.json"
compare() { python3 "$root/tools/launchpad/web-suite/compare.py" "$1"; }
usage() {
  echo "Usage: $0 (--paths PATH... | --changed REF) [--compare] | --compare [REPORT]" >&2
  exit 2
}
cd "$root/apps/launchpad/web"
if [[ ${1:-} == --compare && ${2:-} != --* ]]; then
  (( $# <= 2 )) || usage
  compare "${2:-$report}"
  exit
fi
check=false
args=()
for arg in "$@"; do
  if [[ $arg == --compare ]]; then check=true; else args+=("$arg"); fi
done
set -- "${args[@]}"
(( $# >= 2 )) || usage
mode=$1
shift
case $mode in
  --paths)
    for path in "$@"; do
      [[ $path != -* && -e $path ]] || usage
    done
    command=(run "$@")
    ;;
  --changed)
    (( $# == 1 )) || usage
    base=$(git rev-parse --verify --end-of-options "$1^{commit}")
    # Vitest related includes moduleId matches (edited tests) and importers.
    # Include untracked tests and both sides of renames.
    changes=$(mktemp "$out/changes.XXXXXX")
    trap 'rm -f "$changes"' EXIT
    git -C "$root" diff --no-renames --name-only -z "$base" > "$changes"
    git -C "$root" ls-files -zo --exclude-standard >> "$changes"
    mapfile -d '' -t files < "$changes"
    if (( ! ${#files[@]} )); then
      echo "No changes since $base"
      echo '{"success":true,"testResults":[],"numFailedTests":0}' > "$report"
      if $check; then compare "$report"; fi
      exit 0
    fi
    command=(related --run --passWithNoTests "${files[@]/#/$root/}")
    ;;
  *) usage ;;
esac
# Never compare a stale report after an interrupted run.
: > "$report"
status=0
pnpm exec vitest "${command[@]}" --reporter=default --reporter=json --outputFile="$report" || status=$?
echo "Report: $report"
if $check && (( status <= 1 )); then
  compare "$report"
else
  exit "$status"
fi
