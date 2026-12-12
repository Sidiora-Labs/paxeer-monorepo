\ir guard.sql

SELECT pg_temp.check_ok(EXISTS (
    SELECT FROM pg_roles WHERE rolname ~ '^candles_runtime(_t[0-9a-f]+)?$'
    AND has_schema_privilege(oid,'indexer','USAGE')
    AND has_column_privilege(oid,'indexer.indexer_raw_logs_v1','data','SELECT')
    AND has_column_privilege(oid,'indexer.indexer_raw_logs_v1','topics','SELECT')
    AND has_column_privilege(oid,'indexer.indexer_canonical_creations_v1','payload','SELECT')
    AND has_function_privilege(oid,'api_stream.append_candle(jsonb,jsonb)','EXECUTE')
    AND has_column_privilege(oid,'candles.chart_exact','snapshot','UPDATE')
), 'chart runtime grants for evidence, candles and stream');
SELECT pg_temp.check_ok(EXISTS (
    SELECT FROM pg_roles WHERE rolname ~ '^api_rest_runtime(_t[0-9a-f]+)?$'
    AND has_column_privilege(oid,'candles.chart_exact_v1','snapshot','SELECT')
), 'API candle reader grants');

CREATE TEMP TABLE pools AS SELECT pool, count(*) fills FROM candles.chart_inbox GROUP BY pool;
SELECT pg_temp.check_ok(NOT EXISTS (
    SELECT FROM indexer.delivery_partition_producers p
    LEFT JOIN candles.delivery_partition_offsets c ON c.partition_key=p.partition_key
        AND c.partition_kind=p.partition_kind AND c.consumer_id='charts' AND c.projection_generation='g1'
    LEFT JOIN stats.delivery_partition_offsets s ON s.partition_key=p.partition_key
        AND s.partition_kind=p.partition_kind AND s.consumer_id='stats' AND s.projection_generation='g1'
    WHERE p.partition_kind='market' AND p.projection_version='accounting-market-v1'
        AND p.last_sequence>0 AND (c.next_sequence IS DISTINCT FROM p.last_sequence+1
            OR s.next_sequence IS DISTINCT FROM p.last_sequence+1)
), 'charts and stats caught up with market producers');
SELECT pg_temp.check_ok(EXISTS (TABLE pools) AND NOT EXISTS (
    SELECT FROM candles.chart_inbox WHERE chain_id <> '125' OR pool !~ '^0x[0-9a-f]{40}$'
) AND NOT EXISTS (
    SELECT FROM pools p LEFT JOIN candles.chart_pool_fences f USING(pool)
    LEFT JOIN candles.chart_series_clock c USING(pool,chain_id)
    WHERE f.chain_id IS DISTINCT FROM '125' OR f.frozen OR c.has_gaps IS DISTINCT FROM false
) AND NOT EXISTS (SELECT FROM candles.chart_exact e LEFT JOIN pools p USING(pool)
    WHERE p.pool IS NULL OR e.chain_id <> '125'), 'chain 125, unfrozen pools and continuous clocks');

SELECT pg_temp.check_ok(NOT EXISTS (
    SELECT FROM candles.chart_inbox i WHERE 1 <> (
        SELECT count(*) FROM indexer.indexer_raw_logs_v1 r
        JOIN indexer.indexer_canonical_creations_v1 c ON c.height<=r.height
        JOIN indexer.indexer_accounting_fills_v1 a ON a.pool_address=c.pool
        WHERE c.pool=i.pool AND c.payload->>'token'=i.fill#>>'{token,address}'
          AND c.payload#>>'{metadata,totalSupply}' ~ '^[1-9][0-9]*$'
          AND c.payload#>>'{metadata,decimals}'=i.fill#>>'{token,decimals}'
          AND r.chain_id=125 AND r.transaction_hash=i.tx_hash AND r.log_index=i.log_index
          AND r.height=(i.fill#>>'{position,height}')::bigint
          AND r.transaction_index=(i.fill#>>'{position,transactionIndex}')::bigint
          AND r.block_hash=i.fill#>>'{position,blockHash}' AND r.emitter=i.emitter
          AND a.payload=i.fill AND a.source_fact_digest=encode(i.digest,'hex'))
), 'one canonical creation, Swap log and accounting proof per fill');

-- Stats uses a global upper bound. Match the latest committed fill for THIS
-- pool under that bound, not another pool's trade at the global height.
CREATE TEMP VIEW heads AS
SELECT p.pool,p.fills,e.snapshot,doc->>'spotPriceWad' wad,
       f.fill->'position' pos, f.fill->>'sourceFillId' source_id
FROM pools p
LEFT JOIN LATERAL (SELECT snapshot FROM candles.chart_exact
    WHERE pool=p.pool AND interval='1m' ORDER BY start DESC LIMIT 1) e ON true
LEFT JOIN (SELECT topic,convert_from(frame,'UTF8')::jsonb->'payload' doc
    FROM api_stream.stream_projection) s ON topic='market.stats.'||p.pool
LEFT JOIN LATERAL (SELECT fill FROM stats.accounting_market_commits_v1
    WHERE pool=p.pool AND projection_version='accounting-market-v1'
    AND ((fill#>>'{position,height}')::numeric,(fill#>>'{position,transactionIndex}')::numeric,
         (fill#>>'{position,logIndex}')::numeric) <=
        ((doc#>>'{sourceUpperPosition,height}')::numeric,
         (doc#>>'{sourceUpperPosition,transactionIndex}')::numeric,
         (doc#>>'{sourceUpperPosition,logIndex}')::numeric)
    ORDER BY sequence DESC LIMIT 1) f ON true;

CREATE TEMP VIEW aligned AS SELECT *, (
    wad ~ '^[0-9]+$' AND source_id=snapshot#>>'{closeSource,sourceFillId}'
    AND (pos->>'height')::numeric=(snapshot#>>'{lastPosition,height}')::numeric
    AND (pos->>'transactionIndex')::numeric=(snapshot#>>'{lastPosition,transactionIndex}')::numeric
    AND (pos->>'logIndex')::numeric=(snapshot#>>'{lastPosition,logIndex}')::numeric
) same_position FROM heads;
SELECT pg_temp.check_ok(same_position,'stats at last fill '||pool) FROM aligned ORDER BY pool;

SELECT count(*) n,sum(fills) m,string_agg(pool,' ' ORDER BY pool) pool_list FROM pools \gset
SELECT EXISTS (SELECT FROM candles.chart_exact WHERE snapshot->>'algorithmVersion'
    IS DISTINCT FROM 'qualified-exact-v2') AS resume \gset
\if :resume
-- Keep the original rollback point on repeat. A partial or foreign migration
-- must be restored explicitly, never backed up as an exact series.
SELECT pg_temp.check_ok(NOT EXISTS (SELECT FROM candles.chart_exact WHERE
    snapshot->>'algorithmVersion' IS DISTINCT FROM 'qualified-mark-v3'),
    'mixed or unknown series: restore the original backup before retrying');
SELECT split_part(run_id,'-',1) backup FROM candles.chart_rebuild_runs
WHERE status='promoted' AND run_id ~ '^marks_[0-9]{20}-0x[0-9a-f]{40}$'
GROUP BY 1 HAVING count(*)=:n ORDER BY 1 DESC LIMIT 1 \gset
SELECT pg_temp.check_ok(NOT EXISTS (SELECT FROM pools p WHERE NOT EXISTS (
    SELECT FROM candles.chart_rebuild_runs r JOIN candles.chart_series_clock c USING(pool)
    WHERE r.pool=p.pool AND r.run_id=:'backup'||'-'||p.pool AND r.promotion_epoch=c.revision
)), 'already promoted at these revisions');
\else
SELECT pg_temp.check_ok(NOT EXISTS (TABLE candles.chart_rollup_pending)
    AND NOT EXISTS (SELECT FROM candles.chart_outbox WHERE published_at IS NULL)
    AND NOT EXISTS (SELECT FROM api_stream.stream_projection p
        LEFT JOIN api_stream.stream_delivery_offsets o USING(partition_id)
        WHERE starts_with(topic,'market.candles.') AND coalesce(next_sequence,1)<=p.sequence),
    'rollups, chart outbox and API candle relay drained');
SELECT 'marks_'||to_char(clock_timestamp(),'YYYYMMDDHH24MISSUS') backup \gset
CREATE SCHEMA :"backup";
REVOKE ALL ON SCHEMA :"backup" FROM PUBLIC;
LOCK TABLE api_stream.stream_projection, api_stream.stream_delivery_outbox IN SHARE MODE;
SELECT format('CREATE TABLE %I.%I AS TABLE %I.%I', :'backup',tablename,schemaname,tablename)
FROM targets \gexec
CREATE TABLE :"backup".manifest AS
SELECT *, pg_temp.fingerprint(:'backup',tablename) AS digest FROM targets;
\endif
COMMIT;
\echo BACKUP :backup
BEGIN;
LOCK TABLE candles.delivery_partition_leases, candles.delivery_partition_offsets,
    api_stream.stream_delivery_offsets, api_stream.stream_delivery_publications IN SHARE MODE NOWAIT;
SELECT pg_temp.check_ok(NOT EXISTS (TABLE writers) AND NOT EXISTS (
    SELECT FROM candles.delivery_partition_leases WHERE expires_at>clock_timestamp()
), 'writers still disconnected');
\setenv MARK_POOLS :pool_list
\setenv MARK_BACKUP :backup
\! for pool in $MARK_POOLS; do echo "POOL $pool run=$MARK_BACKUP-$pool"; "$CHARTS_MARKS" candles "$pool" "$MARK_BACKUP-$pool" 2>&1 || exit 1; done
SELECT pg_temp.check_ok(NOT :SHELL_ERROR, 'all pool promotions');

SELECT pg_temp.check_ok(NOT EXISTS (
    SELECT FROM candles.chart_exact e FULL JOIN :"backup".chart_exact b USING(chain_id,pool,interval,start)
    WHERE e.snapshot->>'algorithmVersion' IS DISTINCT FROM 'qualified-mark-v3'
       OR b.snapshot->>'algorithmVersion' IS DISTINCT FROM 'qualified-exact-v2'
       OR EXISTS (SELECT FROM unnest(ARRAY['trades','volumeUsdlRaw','volumeTokenRaw',
          'buyVolumeUsdlRaw','sellVolumeUsdlRaw','firstPosition','lastPosition']) k
          WHERE e.snapshot->k IS DISTINCT FROM b.snapshot->k)
) AND NOT EXISTS ((TABLE candles.chart_inbox EXCEPT TABLE :"backup".chart_inbox)
    UNION ALL (TABLE :"backup".chart_inbox EXCEPT TABLE candles.chart_inbox)),
    'v3 only, same buckets, counts, volumes, positions and fills');
SELECT pg_temp.check_ok(same_position AND
    (snapshot#>>'{close,denominator}')::numeric>0 AND
    (snapshot#>>'{close,numerator}')::numeric*1000000000000000000 =
        wad::numeric*(snapshot#>>'{close,denominator}')::numeric,
    format('pool=%s fills=%s close=%s/%s statsWad=%s position=%s/%s/%s',pool,fills,
        snapshot#>>'{close,numerator}',snapshot#>>'{close,denominator}',wad,
        pos->>'height',pos->>'transactionIndex',pos->>'logIndex')) FROM aligned ORDER BY pool;
COMMIT;
\echo CUTOVER DATABASE OK pools=:n fills=:m backup=:backup
