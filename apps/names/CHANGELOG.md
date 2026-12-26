# Unreleased

Use the native names kit 0.2.0 and default to 0x1028. Check liveness and
the consensus chain ID and header freshness before serving content. Return 410 for an ended name, 404
for a missing site and 503 for an inactive or stalled chain or a proof limit. The earlier
digest-only proof could still verify an expired site or an indefinitely
stale subname after a sale.
