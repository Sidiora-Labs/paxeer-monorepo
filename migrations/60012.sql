-- Each complete primary key contributes exactly one height. Adjacent heights
-- coalesce, so a healthy stream occupies a single range regardless of age.
CREATE TABLE indexer.indexer_complete_heights (
    chain_id integer NOT NULL,
    stream_id text NOT NULL,
    heights int8multirange NOT NULL,
    PRIMARY KEY (chain_id, stream_id)
);
CREATE VIEW indexer.indexer_complete_heights_v1 AS
    SELECT chain_id, stream_id, heights FROM indexer.indexer_complete_heights;
REVOKE ALL ON indexer.indexer_complete_heights, indexer.indexer_complete_heights_v1 FROM PUBLIC;

-- Only the trigger may maintain the summary. Concurrent writers serialize
-- through the same stream row, including when the stream is first seen.
CREATE FUNCTION indexer.maintain_complete_heights() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    IF TG_OP = 'TRUNCATE' THEN
        DELETE FROM indexer.indexer_complete_heights;
        RETURN NULL;
    END IF;
    IF TG_OP <> 'INSERT' AND OLD.fetch_complete AND OLD.required_decode_complete THEN
        UPDATE indexer.indexer_complete_heights
        SET heights = heights - int8multirange(int8range(OLD.height, NULLIF(OLD.height, 9223372036854775807) + 1))
        WHERE chain_id = OLD.chain_id AND stream_id = OLD.stream_id;
    END IF;
    IF TG_OP <> 'DELETE' AND NEW.fetch_complete AND NEW.required_decode_complete THEN
        INSERT INTO indexer.indexer_complete_heights AS c
        VALUES (NEW.chain_id, NEW.stream_id, int8multirange(int8range(NEW.height, NULLIF(NEW.height, 9223372036854775807) + 1)))
        ON CONFLICT (chain_id, stream_id) DO UPDATE SET heights = c.heights + excluded.heights;
    END IF;
    RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION indexer.maintain_complete_heights() FROM PUBLIC;

-- CREATE TRIGGER excludes writers until the transactional backfill commits.
CREATE TRIGGER maintain_complete_heights
AFTER INSERT OR DELETE OR UPDATE OF chain_id, stream_id, height, fetch_complete, required_decode_complete
ON indexer.indexer_block_completeness
FOR EACH ROW EXECUTE FUNCTION indexer.maintain_complete_heights();
CREATE TRIGGER clear_complete_heights AFTER TRUNCATE ON indexer.indexer_block_completeness
FOR EACH STATEMENT EXECUTE FUNCTION indexer.maintain_complete_heights();

-- Avoid materializing millions of singleton ranges for contiguous streams.
-- For a fragmented stream, height minus its ordinal is constant per run.
WITH bounds AS (
    SELECT chain_id, stream_id, min(height) AS lo, max(height) AS hi, count(*) AS n
    FROM indexer.indexer_block_completeness
    WHERE fetch_complete AND required_decode_complete
    GROUP BY chain_id, stream_id
)
INSERT INTO indexer.indexer_complete_heights
SELECT b.chain_id, b.stream_id,
    CASE WHEN b.hi::numeric - b.lo + 1 = b.n THEN
        int8multirange(int8range(b.lo, NULLIF(b.hi, 9223372036854775807) + 1))
    ELSE (
        SELECT range_agg(int8range(lo, NULLIF(hi, 9223372036854775807) + 1))
        FROM (
            SELECT min(height) AS lo, max(height) AS hi
            FROM (
                SELECT height, height::numeric - row_number() OVER (ORDER BY height) AS run
                FROM indexer.indexer_block_completeness
                WHERE chain_id = b.chain_id AND stream_id = b.stream_id
                  AND fetch_complete AND required_decode_complete
            ) numbered GROUP BY run
        ) spans
    ) END
FROM bounds b;
