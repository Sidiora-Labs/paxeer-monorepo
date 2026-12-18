#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")"
export LD_LIBRARY_PATH="$PWD/lib"
unset PILOT_KEY_FILE
case "${MODE:-dry}" in
  dry|watch)
    [ -z "${PILOT_KEY:-}" ] || { echo "$MODE forbids a key" >&2; exit 1; }
    ;;
  live|setup)
    [ "${OWNER_APPROVED:-}" = BTC_PILOT_20000 ] && [ -n "${PILOT_ACCOUNT:-}" ] && [ -n "${PILOT_KEY:-}" ] ||
      { echo "missing $MODE authorization, account or key" >&2; exit 1; }
    material=$PILOT_KEY
    unset PILOT_KEY
    PILOT_KEY_FILE=$(mktemp /dev/shm/pilot.XXXXXXXXXX)
    export PILOT_KEY_FILE
    printf '%s' "$material" > "$PILOT_KEY_FILE"
    unset material
    ;;
  *) echo "invalid mode" >&2; exit 1 ;;
esac
unset PILOT_KEY
exec ./pilot
