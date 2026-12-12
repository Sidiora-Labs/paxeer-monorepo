\ir guard.sql
SELECT pg_temp.check_ok(:'backup' ~ '^marks_[0-9]{20}$' AND EXISTS (
    SELECT FROM pg_namespace WHERE nspname=:'backup' AND nspowner=current_user::regrole),
    'administrator-owned backup');
SELECT pg_temp.check_ok(NOT EXISTS (
    (SELECT *,pg_temp.fingerprint(:'backup',tablename) FROM targets EXCEPT ALL TABLE :"backup".manifest)
) AND NOT EXISTS (
    (SELECT schemaname,tablename FROM :"backup".manifest EXCEPT ALL TABLE targets)
), 'complete manifest and backup hashes');

-- Refuse stale restores. No consumer may have observed a correction and
-- no fill, new promotion or publication may be lost.
LOCK TABLE api_stream.stream_projection, api_stream.stream_delivery_outbox IN ACCESS EXCLUSIVE MODE;
SELECT format('LOCK TABLE candles.%I IN ACCESS EXCLUSIVE MODE',tablename)
FROM targets WHERE schemaname='candles' ORDER BY tablename \gexec
SELECT pg_temp.check_ok(NOT EXISTS (
    (TABLE candles.chart_inbox EXCEPT TABLE :"backup".chart_inbox)
    UNION ALL (TABLE :"backup".chart_inbox EXCEPT TABLE candles.chart_inbox)
) AND NOT EXISTS (
    SELECT FROM candles.chart_rebuild_runs r LEFT JOIN :"backup".chart_rebuild_runs b USING(run_id)
    WHERE b.run_id IS NULL AND r.run_id <> :'backup'||'-'||r.pool
) AND NOT EXISTS (
    SELECT FROM candles.chart_outbox o LEFT JOIN :"backup".chart_outbox b USING(id)
    WHERE b.id IS NULL AND o.published_at IS NOT NULL
), 'no later fills, foreign rebuilds or published chart changes');

CREATE TEMP TABLE parts AS
SELECT partition_id FROM api_stream.stream_projection WHERE starts_with(topic,'market.candles.')
UNION SELECT partition_id FROM :"backup".stream_projection WHERE starts_with(topic,'market.candles.');
SELECT pg_temp.check_ok(NOT EXISTS (
    (SELECT * FROM api_stream.stream_delivery_offsets JOIN parts USING(partition_id)
     EXCEPT SELECT * FROM :"backup".stream_delivery_offsets JOIN parts USING(partition_id))
) AND NOT EXISTS (
    (SELECT * FROM api_stream.stream_delivery_publications JOIN parts USING(partition_id)
     EXCEPT SELECT * FROM :"backup".stream_delivery_publications JOIN parts USING(partition_id))
), 'API has not relayed corrections');

-- TRUNCATE the closed FK set together. Immutable audit triggers stay enabled.
SELECT 'TRUNCATE '||string_agg(format('candles.%I',tablename),',')
FROM targets WHERE schemaname='candles' \gexec
SELECT format('INSERT INTO candles.%I SELECT * FROM %I.%I',tablename,:'backup',tablename)
FROM targets WHERE schemaname='candles'
ORDER BY tablename NOT IN ('chart_rebuild_runs','chart_stream_sources') \gexec

-- Other services share these tables. Only rewind the candle partitions.
DELETE FROM api_stream.stream_delivery_outbox o USING parts p WHERE p.partition_id=o.partition_id;
DELETE FROM api_stream.stream_delivery_offsets o USING parts p WHERE p.partition_id=o.partition_id;
DELETE FROM api_stream.stream_projection o USING parts p WHERE p.partition_id=o.partition_id;
SELECT format('INSERT INTO api_stream.%I OVERRIDING SYSTEM VALUE SELECT b.* FROM %I.%I b JOIN parts USING(partition_id)',
    tablename,:'backup',tablename)
FROM targets WHERE schemaname='api_stream'
ORDER BY array_position(ARRAY['stream_projection','stream_delivery_offsets',
    'stream_delivery_outbox','stream_delivery_publications'],tablename::text) \gexec

SELECT format('SELECT pg_temp.check_ok(NOT EXISTS (
    (SELECT * FROM %1$I.%2$I %3$s EXCEPT ALL SELECT * FROM %4$I.%2$I %3$s)
    UNION ALL (SELECT * FROM %4$I.%2$I %3$s EXCEPT ALL SELECT * FROM %1$I.%2$I %3$s)),
    %5$L)',schemaname,tablename,
    CASE WHEN schemaname='api_stream' THEN 'JOIN parts USING(partition_id)' ELSE '' END,
    :'backup','row equality '||tablename)
FROM targets ORDER BY tablename \gexec
COMMIT;
\echo RESTORE DATABASE OK backup=:backup
