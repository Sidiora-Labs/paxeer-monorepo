-- Owner-only maintenance. A missing or zero keep window is a strict no-op.
-- Preserve exact facts, including the per-block timestamps used by readers.
CREATE TABLE indexer.indexer_history_ranges (
 chain_id integer NOT NULL CHECK (chain_id=125),
 stream_id text NOT NULL,
 first_height bigint NOT NULL CHECK(first_height>=0),
 last_height bigint NOT NULL CHECK(last_height>=first_height AND last_height-first_height<1024),
 blocks indexer.indexer_block_completeness[] NOT NULL,
 commits indexer.indexer_ingest_commits[] NOT NULL,
 heads indexer.indexer_committed_heads[] NOT NULL,
 batch_ids text[] NOT NULL,
 authorization_id text NOT NULL,
 PRIMARY KEY(chain_id,stream_id,first_height),
 CHECK(cardinality(blocks)=last_height-first_height+1)
);
CREATE INDEX indexer_history_batch ON indexer.indexer_history_ranges USING gin(batch_ids);
REVOKE ALL ON indexer.indexer_history_ranges FROM PUBLIC;

-- A folded height is still complete. Do not punch holes in the replay summary
-- when the owner moves a verified run into cold storage.
CREATE OR REPLACE FUNCTION indexer.is_folded(c integer,s text,h bigint) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM indexer.indexer_history_ranges
  WHERE chain_id=c AND stream_id=s AND first_height BETWEEN greatest(0,h)-1023 AND h AND last_height>=h)
$$;
REVOKE ALL ON FUNCTION indexer.is_folded(integer,text,bigint) FROM PUBLIC;

CREATE FUNCTION indexer.fold_history(auth text, actor text, stream text, lo bigint, hi bigint)
RETURNS integer LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
 keep bigint := coalesce(nullif(current_setting('indexer.retention_keep_blocks',true),''),'0')::bigint;
 tip bigint;
 n integer;
BEGIN
 IF keep=0 THEN RETURN 0; END IF;
 IF keep<1 OR lo IS NULL OR hi IS NULL OR lo<0 OR hi<lo OR hi-lo>=1024 THEN
  RAISE EXCEPTION 'invalid retention window';
 END IF;
 PERFORM 1 FROM indexer.indexer_replay_authorizations
 WHERE authorization_id=auth AND operator_identity=actor AND action='retention'
 AND target=stream AND from_height<=lo AND to_height>=hi AND revoked_at IS NULL
 AND expires_at>clock_timestamp() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'retention authorization required'; END IF;
 -- Serialize against ingestion, historical replay and conflicting observations.
 LOCK TABLE indexer.indexer_block_completeness,indexer.indexer_ingest_commits,
  indexer.indexer_committed_heads IN SHARE ROW EXCLUSIVE MODE NOWAIT;
 SELECT least(raw_complete_height,typed_complete_height) INTO STRICT tip
 FROM indexer.indexer_ingest_watermarks WHERE chain_id=125 AND stream_id=stream;
 IF tip<keep OR hi>tip-keep OR NOT EXISTS (
  SELECT FROM indexer.indexer_committed_heads
  WHERE chain_id=125 AND stream_id=stream AND height>hi
 ) THEN RAISE EXCEPTION 'inside recent window or no successor head'; END IF;
 IF NOT coalesce((SELECT range_agg(numrange(from_height,to_height+1::numeric,'[)'))
    @> numrange(lo,hi+1::numeric,'[)') FROM indexer.indexer_archive_segments
    WHERE source_stream=stream AND from_height<=hi AND to_height>=lo AND verified_at IS NOT NULL),false)
 THEN RAISE EXCEPTION 'missing verified archive'; END IF;
 IF EXISTS (SELECT FROM indexer.indexer_committed_heads
   WHERE chain_id=125 AND stream_id=stream AND height BETWEEN lo AND hi AND integrity<>'healthy')
 THEN RAISE EXCEPTION 'quarantined head'; END IF;
 INSERT INTO indexer.indexer_history_ranges
 SELECT 125,stream,lo,hi,
  ARRAY(SELECT b FROM indexer.indexer_block_completeness b WHERE chain_id=125 AND stream_id=stream
   AND height BETWEEN lo AND hi AND fetch_complete AND required_decode_complete ORDER BY height),
  ARRAY(SELECT c FROM indexer.indexer_ingest_commits c WHERE chain_id=125 AND stream_id=stream
   AND last_complete_height BETWEEN lo AND hi ORDER BY last_complete_height,batch_id),
  ARRAY(SELECT h FROM indexer.indexer_committed_heads h WHERE chain_id=125 AND stream_id=stream
   AND height BETWEEN lo AND hi ORDER BY height),
  ARRAY(SELECT batch_id FROM indexer.indexer_ingest_commits WHERE chain_id=125 AND stream_id=stream
   AND last_complete_height BETWEEN lo AND hi),auth;
 DELETE FROM indexer.indexer_block_completeness WHERE chain_id=125 AND stream_id=stream AND height BETWEEN lo AND hi;
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n<>hi-lo+1 THEN RAISE EXCEPTION 'noncontiguous history'; END IF;
 -- The 60012 trigger removed these heights on DELETE. The archived
 -- blocks still contribute to statistics coverage in the same transaction.
 UPDATE indexer.indexer_complete_heights
 SET heights=heights + int8multirange(int8range(lo,hi+1))
 WHERE chain_id=125 AND stream_id=stream;
 DELETE FROM indexer.indexer_ingest_commits WHERE chain_id=125 AND stream_id=stream AND last_complete_height BETWEEN lo AND hi;
 DELETE FROM indexer.indexer_committed_heads WHERE chain_id=125 AND stream_id=stream AND height BETWEEN lo AND hi;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION indexer.fold_history(text,text,text,bigint,bigint) FROM PUBLIC;

-- Keep archived identities immutable. Replay inserts use DO NOTHING and
-- subsequently compare every field through the same read interface.
CREATE FUNCTION indexer.protect_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF TG_TABLE_NAME='indexer_ingest_commits' THEN
  IF EXISTS (SELECT FROM indexer.indexer_history_ranges WHERE chain_id=NEW.chain_id
   AND stream_id=NEW.stream_id AND batch_ids @> ARRAY[NEW.batch_id])
   OR indexer.is_folded(NEW.chain_id,NEW.stream_id,NEW.last_complete_height)
  THEN RAISE EXCEPTION 'archived commit' USING ERRCODE='23505'; END IF;
 ELSIF NEW.height<=9223372036854775807 AND indexer.is_folded(NEW.chain_id,NEW.stream_id,NEW.height::bigint) THEN
  IF TG_TABLE_NAME='indexer_block_completeness' THEN
   -- An idempotent backfill may observe a cold block again. Never swallow
   -- a conflicting block just because its original key has been folded.
   IF EXISTS (
    SELECT FROM indexer.indexer_history_ranges r
    WHERE r.chain_id=NEW.chain_id AND r.stream_id=NEW.stream_id
     AND r.first_height BETWEEN NEW.height-1023 AND NEW.height AND r.last_height>=NEW.height
     AND (r.blocks[(NEW.height-r.first_height+1)::integer]).block_hash=NEW.block_hash
     AND (r.blocks[(NEW.height-r.first_height+1)::integer]).raw_count=NEW.raw_count
     AND NEW.fetch_complete AND NEW.required_decode_complete
   ) THEN RETURN NULL; END IF;
   RAISE EXCEPTION 'conflicting archived block' USING ERRCODE='23505';
  END IF;
  RAISE EXCEPTION 'archived head is immutable';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION indexer.protect_history() FROM PUBLIC;
CREATE TRIGGER protect_history BEFORE INSERT ON indexer.indexer_block_completeness
 FOR EACH ROW EXECUTE FUNCTION indexer.protect_history();
CREATE TRIGGER protect_history BEFORE INSERT ON indexer.indexer_ingest_commits
 FOR EACH ROW EXECUTE FUNCTION indexer.protect_history();
CREATE TRIGGER protect_history BEFORE INSERT ON indexer.indexer_committed_heads
 FOR EACH ROW EXECUTE FUNCTION indexer.protect_history();

CREATE OR REPLACE VIEW indexer.indexer_block_completeness_v1 AS
 SELECT b.* FROM indexer.indexer_block_completeness b
 UNION ALL
 SELECT r.chain_id,r.stream_id,b.height,b.block_hash,b.raw_count,b.fetch_complete,b.required_decode_complete,b.completed_at
 FROM indexer.indexer_history_ranges r CROSS JOIN LATERAL unnest(r.blocks) b;
CREATE OR REPLACE VIEW indexer.indexer_ingest_commits_v1 AS
 SELECT chain_id,stream_id,batch_id,previous_height,last_complete_height,block_hash,record_count FROM indexer.indexer_ingest_commits
 UNION ALL
 SELECT r.chain_id,r.stream_id,c.batch_id,c.previous_height,c.last_complete_height,c.block_hash,c.record_count
 FROM indexer.indexer_history_ranges r CROSS JOIN LATERAL unnest(r.commits) c;


CREATE VIEW indexer.indexer_all_heads AS
 SELECT h.* FROM indexer.indexer_committed_heads h
 UNION ALL
 SELECT r.chain_id,r.stream_id,h.height,h.block_hash,h.integrity,h.source_id,h.observed_at
 FROM indexer.indexer_history_ranges r CROSS JOIN LATERAL unnest(r.heads) h;
REVOKE ALL ON indexer.indexer_all_heads FROM PUBLIC;
-- Apply the same cross-stream conflict and live quarantine rules to both tiers.
CREATE OR REPLACE VIEW indexer.indexer_committed_heads_v2 AS
SELECT DISTINCT ON (h.chain_id,h.height) h.chain_id,h.height,h.block_hash,
CASE WHEN h.block_hash<>(
 SELECT conflicting.block_hash FROM indexer.indexer_all_heads conflicting
 WHERE conflicting.chain_id=h.chain_id AND conflicting.height=h.height
 ORDER BY conflicting.block_hash LIMIT 1
) OR EXISTS (
 SELECT 1 FROM indexer.indexer_all_heads quarantined
 WHERE quarantined.chain_id=h.chain_id AND quarantined.height=h.height AND quarantined.integrity='quarantined'
 OFFSET 0
) OR EXISTS (
 SELECT 1 FROM indexer.indexer_quarantine q
 WHERE q.chain_id=h.chain_id AND q.height<=h.height AND q.required AND q.resolution='unresolved'
 AND h.height=(
  SELECT source.height FROM indexer.indexer_all_heads source
  WHERE source.chain_id=h.chain_id AND source.stream_id=q.stream_id AND source.height>=h.height
  ORDER BY source.height LIMIT 1
 )
 AND NOT EXISTS (
  SELECT 1 FROM indexer.indexer_quarantine_waivers w
  JOIN indexer.indexer_replay_authorizations a ON a.authorization_id=w.authorization_id
  WHERE w.raw_digest=q.raw_digest AND w.requirement=q.requirement
  AND q.height BETWEEN w.from_height AND w.to_height
  AND w.expires_at>clock_timestamp() AND a.expires_at>clock_timestamp() AND a.revoked_at IS NULL
 )
) THEN 'quarantined' ELSE 'healthy' END AS integrity
FROM indexer.indexer_all_heads h
ORDER BY h.chain_id,h.height DESC,h.block_hash DESC;
CREATE OR REPLACE VIEW indexer.indexer_committed_heads_v1 AS SELECT h.chain_id,h.stream_id,h.height,h.block_hash,CASE WHEN h.integrity='healthy' THEN v.integrity ELSE 'quarantined' END AS integrity,h.source_id,h.observed_at FROM indexer.indexer_all_heads h JOIN indexer.indexer_committed_heads_v2 v ON v.chain_id=h.chain_id AND v.height=h.height;
