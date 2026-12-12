#!/bin/sh
set -eu
if [ "$#" -ne 1 ]; then
    echo "RESTORE REFUSED supply one marks backup schema"
    exit 1
fi
case $0 in
    */*) dir=${0%/*} ;;
    *) dir=. ;;
esac
exec 3>&1
if ! error=$(psql -XqAt -v ON_ERROR_STOP=1 -v backup="$1" -f "$dir/restore.sql" 2>&1 >&3); then
    printf '%s\n' "$error" >&2
    reason=${error#*ERROR:  }
    printf 'RESTORE REFUSED %s\n' "${reason%%'
'*}"
    exit 1
fi
