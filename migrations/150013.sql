-- Owner maintenance only. No automatic retention and no runtime DELETE grant.
CREATE FUNCTION stats.prune_analytics_replay(keep_ids bigint DEFAULT 0)
RETURNS bigint LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE removed bigint;
BEGIN
    IF keep_ids IS NULL OR keep_ids = 0 THEN RETURN 0; END IF;
    IF keep_ids < 10000 THEN
        RAISE EXCEPTION 'keep at least 10000 replay cursor IDs';
    END IF;
    DELETE FROM stats.analytics_outbox
    WHERE id IN (
        SELECT id FROM stats.analytics_outbox
        WHERE id <= (SELECT max(id) FROM stats.analytics_outbox) - keep_ids
        ORDER BY id LIMIT 1000
    );
    GET DIAGNOSTICS removed = ROW_COUNT;
    RETURN removed;
END
$$;
REVOKE ALL ON FUNCTION stats.prune_analytics_replay(bigint) FROM PUBLIC;
