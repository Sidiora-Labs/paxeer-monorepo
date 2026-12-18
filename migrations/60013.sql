-- One row per maximal contiguous run. The bootstrap and trigger installation
-- must share a transaction and exclude writers, including replay backfills.
LOCK TABLE indexer.indexer_block_completeness IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE indexer.indexer_complete_ranges (
 chain_id integer NOT NULL,
 stream_id text NOT NULL,
 first_height bigint NOT NULL CHECK (first_height >= 0),
 last_height bigint NOT NULL CHECK (last_height >= first_height),
 PRIMARY KEY (chain_id,stream_id,first_height)
);
REVOKE ALL ON indexer.indexer_complete_ranges FROM PUBLIC;

-- 60012 already maintains exact spans under this same table lock.
-- Expand those spans instead of scanning the per-block ledger again.
INSERT INTO indexer.indexer_complete_ranges
SELECT chain_id, stream_id, greatest(0, lower(span)),
       coalesce(upper(span) - 1, 9223372036854775807)
FROM indexer.indexer_complete_heights CROSS JOIN LATERAL unnest(heights) span
WHERE upper_inf(span) OR upper(span) > 0;

-- Retention replaces this hook once the owner installs the history store.
CREATE FUNCTION indexer.is_folded(c integer,s text,h bigint) RETURNS boolean
LANGUAGE sql STABLE AS 'SELECT false';
REVOKE ALL ON FUNCTION indexer.is_folded(integer,text,bigint) FROM PUBLIC;

-- The runtime already serializes canonical writers with a lease. Serialize
-- out-of-order replay with them as well, even when no adjacent run exists.
CREATE FUNCTION indexer.maintain_complete_ranges() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
 lo bigint;
 hi bigint;
BEGIN
 IF TG_OP = 'TRUNCATE' THEN
  TRUNCATE indexer.indexer_complete_ranges;
  RETURN NULL;
 END IF;
 IF TG_OP='DELETE' AND indexer.is_folded(OLD.chain_id,OLD.stream_id,OLD.height) THEN RETURN NULL; END IF;
 IF TG_OP <> 'INSERT' AND OLD.height >= 0 AND OLD.fetch_complete AND OLD.required_decode_complete THEN
  PERFORM pg_advisory_xact_lock(OLD.chain_id,hashtext(OLD.stream_id));
  SELECT first_height,last_height INTO STRICT lo,hi
  FROM indexer.indexer_complete_ranges
  WHERE chain_id=OLD.chain_id AND stream_id=OLD.stream_id AND first_height<=OLD.height
  ORDER BY first_height DESC LIMIT 1 FOR UPDATE;
  IF hi < OLD.height THEN RAISE EXCEPTION 'missing complete range'; END IF;
  DELETE FROM indexer.indexer_complete_ranges
   WHERE chain_id=OLD.chain_id AND stream_id=OLD.stream_id AND first_height=lo;
  IF lo < OLD.height THEN
   INSERT INTO indexer.indexer_complete_ranges VALUES (OLD.chain_id,OLD.stream_id,lo,OLD.height-1);
  END IF;
  IF hi > OLD.height THEN
   INSERT INTO indexer.indexer_complete_ranges VALUES (OLD.chain_id,OLD.stream_id,OLD.height+1,hi);
  END IF;
 END IF;
 IF TG_OP <> 'DELETE' AND NEW.height >= 0 AND NEW.fetch_complete AND NEW.required_decode_complete THEN
  PERFORM pg_advisory_xact_lock(NEW.chain_id,hashtext(NEW.stream_id));
  hi := NULL;
  IF NEW.height < 9223372036854775807 THEN
   DELETE FROM indexer.indexer_complete_ranges
    WHERE chain_id=NEW.chain_id AND stream_id=NEW.stream_id AND first_height=NEW.height+1
    RETURNING last_height INTO hi;
  END IF;
  hi := coalesce(hi,NEW.height);
  SELECT first_height INTO lo FROM indexer.indexer_complete_ranges
   WHERE chain_id=NEW.chain_id AND stream_id=NEW.stream_id AND first_height<=NEW.height
   ORDER BY first_height DESC LIMIT 1 FOR UPDATE;
  UPDATE indexer.indexer_complete_ranges SET last_height=hi
   WHERE chain_id=NEW.chain_id AND stream_id=NEW.stream_id AND first_height=lo AND last_height=NEW.height-1;
  IF NOT FOUND THEN
   INSERT INTO indexer.indexer_complete_ranges VALUES (NEW.chain_id,NEW.stream_id,NEW.height,hi);
  END IF;
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION indexer.maintain_complete_ranges() FROM PUBLIC;
CREATE TRIGGER maintain_complete_ranges AFTER INSERT OR UPDATE OR DELETE
 ON indexer.indexer_block_completeness FOR EACH ROW EXECUTE FUNCTION indexer.maintain_complete_ranges();
CREATE TRIGGER clear_complete_ranges AFTER TRUNCATE
 ON indexer.indexer_block_completeness FOR EACH STATEMENT EXECUTE FUNCTION indexer.maintain_complete_ranges();

CREATE VIEW indexer.indexer_complete_ranges_v1 AS
 SELECT chain_id,stream_id,first_height,last_height FROM indexer.indexer_complete_ranges;
REVOKE ALL ON indexer.indexer_complete_ranges_v1 FROM PUBLIC;
