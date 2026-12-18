CREATE INDEX ranking_head_snapshot ON ranking.category_heads (run_id, category);
CREATE INDEX ranking_snapshot_expiry ON ranking.snapshots (((public_header->>'cutoffTime')::bigint));
