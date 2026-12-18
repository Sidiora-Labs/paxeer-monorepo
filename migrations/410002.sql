CREATE INDEX gateway_active_object ON gateway.lineage (object_key, hash)
    INCLUDE (kind) WHERE removed_at IS NULL;
