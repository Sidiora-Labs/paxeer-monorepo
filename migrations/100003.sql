SET LOCAL search_path = "candles", pg_catalog;

-- The global gap check and individual reprocessing checks both exclude
-- resolved deliveries. Do not carry completed history in this index.
CREATE INDEX chart_delivery_unresolved
    ON candles.chart_delivery_attempts (consumer_id, publication_id, wire_digest)
    WHERE NOT resolved;

-- Hash equality supports JSONB of arbitrary size. PostgreSQL rechecks the
-- original JSONB on hits, including collisions, before admitting a fill.
CREATE INDEX chart_inbox_fill ON candles.chart_inbox USING hash (fill)
    WHERE chain_id = '125';

CREATE INDEX chart_rebuild_sources_run
    ON candles.chart_rebuild_stream_sources (run_id);

-- Reprocess authority needs the latest decoder across generations and
-- checks corrected digests within the same publication.
CREATE INDEX chart_reprocess_publication
    ON candles.chart_reprocess_audit (consumer_id, publication_id, id DESC);

CREATE INDEX chart_replay_pool_range
    ON candles.chart_replay_references (pool, to_time, from_time);
CREATE INDEX chart_rollup_pick
    ON candles.chart_rollup_pending (pool, interval, start);
CREATE INDEX chart_inbox_pool ON candles.chart_inbox (chain_id, pool);
