#!/bin/sh
set -eu
export CHARTS_MARKS="${CHARTS_MARKS:-charts-marks}"
if ! command -v "$CHARTS_MARKS" >/dev/null; then
    echo "CUTOVER REFUSED charts-marks unavailable"
    exit 1
fi
# Keep psql's session and its locks alive while the child processes promote.
case $0 in
    */*) dir=${0%/*} ;;
    *) dir=. ;;
esac
exec 3>&1
if ! error=$(psql -XqAt -v ON_ERROR_STOP=1 -f "$dir/cutover.sql" 2>&1 >&3); then
    printf '%s\n' "$error" >&2
    reason=${error#*ERROR:  }
    printf 'CUTOVER REFUSED %s\n' "${reason%%'
'*}"
    exit 1
fi
