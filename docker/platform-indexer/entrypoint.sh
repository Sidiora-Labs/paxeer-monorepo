#!/bin/sh
set -eu

# A names-only replica has no TLS file volume. Full replicas keep the existing
# required-file validation before starting the init supervisor.
if [ "${LAYERX_INDEXER_NAMES_ONLY:-0}" = 1 ] && [ "$*" = serve ]; then
	exec /usr/local/bin/indexer-init "$@"
fi
exec /usr/local/bin/layerx-env-files /usr/local/bin/indexer-init "$@"
