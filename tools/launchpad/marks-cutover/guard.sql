SET search_path = pg_catalog, pg_temp;
SET lock_timeout = '3s';
SET statement_timeout = '60s';
SET timezone = 'UTC';
SET datestyle = 'ISO, YMD';
SET bytea_output = 'hex';
CREATE FUNCTION pg_temp.check_ok(ok boolean, label text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
    IF ok IS NOT TRUE THEN RAISE EXCEPTION 'failed check: %', label; END IF;
    RETURN 'OK ' || label;
END $$;

SELECT pg_temp.check_ok(pg_try_advisory_lock(125, 100002), 'exclusive marks maintenance session');

-- Small maintenance snapshots only. Detect damaged copies before restoring
-- even one table. An empty table has a distinct, deterministic fingerprint.
CREATE FUNCTION pg_temp.fingerprint(s name, t name) RETURNS bytea
LANGUAGE plpgsql AS $$
DECLARE digest bytea;
BEGIN
    EXECUTE format('SELECT sha256(coalesce(string_agg(h, ''''::bytea ORDER BY h), ''''::bytea))
        FROM (SELECT sha256(convert_to(to_jsonb(r)::text,''UTF8'')) h FROM %I.%I r) rows', s, t)
        INTO digest;
    RETURN digest;
END $$;

CREATE TEMP VIEW writers AS
SELECT datname, usename FROM pg_stat_activity
WHERE datname=current_database() AND usename ~ '^(candles|api_rest)_runtime(_t[0-9a-f]+)?$';
SELECT pg_temp.check_ok(NOT EXISTS (TABLE writers), 'charts and API relay disconnected');
SELECT pg_temp.check_ok(NOT EXISTS (SELECT FROM candles.delivery_partition_leases
    WHERE expires_at > clock_timestamp()), 'no live chart lease');

CREATE TEMP TABLE cursors AS TABLE candles.delivery_partition_offsets;
DO $$ BEGIN PERFORM pg_sleep(2); END $$;
BEGIN;
LOCK TABLE candles.delivery_partition_leases, candles.delivery_partition_offsets,
    api_stream.stream_delivery_offsets, api_stream.stream_delivery_publications IN SHARE MODE NOWAIT;
SELECT pg_temp.check_ok(NOT EXISTS (TABLE writers)
    AND NOT EXISTS (SELECT FROM candles.delivery_partition_leases WHERE expires_at > clock_timestamp())
    AND NOT EXISTS ((TABLE cursors EXCEPT TABLE candles.delivery_partition_offsets)
        UNION ALL (TABLE candles.delivery_partition_offsets EXCEPT TABLE cursors)),
    'chart cursors stable for 2 s and writers still stopped');

-- Copy all chart tables including provenance and lineage.
CREATE TEMP TABLE targets AS
SELECT schemaname, tablename FROM pg_tables
WHERE (schemaname='candles' AND starts_with(tablename,'chart_'))
   OR (schemaname='api_stream' AND tablename IN ('stream_projection','stream_delivery_outbox',
       'stream_delivery_offsets','stream_delivery_publications'));
SELECT pg_temp.check_ok(count(*) FILTER (WHERE schemaname='candles')=19
    AND count(*) FILTER (WHERE schemaname='api_stream')=4
    AND to_regclass('candles.chart_rebuild_stream_sources') IS NOT NULL
    AND to_regprocedure('api_stream.append_candle(jsonb,jsonb)') IS NOT NULL,
    'chart rebuild schema and API stream tables') FROM targets;
