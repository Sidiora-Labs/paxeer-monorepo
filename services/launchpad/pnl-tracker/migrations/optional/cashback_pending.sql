-- Optional incipio cashback projection. Install as a trusted migration owner.
-- Apply in a maintenance window. Register each active pair with
-- CALL pnl.register_cashback('campaign','version') before starting the worker.
-- The fill view has no arrival key. A height checkpoint loses late inserts.
CREATE INDEX indexer_fill_event ON indexer.indexer_accounting_fills
 ((payload->'position'->>'transactionHash'), (payload->'position'->>'logIndex'));
CREATE INDEX l18_cashback_event ON pnl.l18_awards(program,version,provenance)
 WHERE kind='cashback';

CREATE TABLE pnl.l18_cashback_programs (
 program text NOT NULL, version text NOT NULL, PRIMARY KEY(program,version)
);
CREATE TABLE pnl.l18_cashback_pending (
 program text NOT NULL, version text NOT NULL, source_fill_id text NOT NULL,
 deployment text, height numeric, tx_index numeric, log_index numeric,
 trader text NOT NULL, tx_hash text, log_text text, provenance text,
 unpriced boolean NOT NULL, PRIMARY KEY(source_fill_id,program,version)
);
CREATE INDEX l18_cashback_order ON pnl.l18_cashback_pending
 (program,version,deployment,unpriced,height,tx_index,log_index);
CREATE INDEX l18_cashback_remove ON pnl.l18_cashback_pending(program,version,provenance);

-- Shared by the one-time backfill and the single-source trigger. Retain raw
-- event strings for canonical verification and numeric keys for ordering.
CREATE VIEW pnl.l18_cashback_candidates AS
 SELECT p.program,p.version,f.source_fill_id,payload->'provenance'->>'deploymentId' AS deployment,
 (pos->>'height')::numeric AS height,(pos->>'transactionIndex')::numeric AS tx_index,
 (pos->>'logIndex')::numeric AS log_index,payload->'attribution'->>'trader' AS trader,
 pos->>'transactionHash' AS tx_hash,pos->>'logIndex' AS log_text,
 '125:'||(pos->>'transactionHash')||':'||(pos->>'logIndex') AS provenance,
 (payload->>'side'='buy'
  AND payload->>'inputDerivationQuality' IN ('receipt_incomplete','abi_unqualified','legacy_unavailable')
  AND payload->>'pricedInputRaw' IS NULL AND payload->>'ammInputAfterFeeRaw' IS NULL) IS TRUE AS unpriced
 FROM indexer.indexer_accounting_fills_v1 f
 CROSS JOIN LATERAL (SELECT payload->'position' AS pos) event
 CROSS JOIN pnl.l18_cashback_programs p
 WHERE payload->'attribution'->>'trader' IS NOT NULL
 AND payload->'attribution'->>'quality' IN ('exact_receipt','qualified_calldata')
 AND NOT EXISTS (SELECT 1 FROM pnl.l18_awards a WHERE a.program=p.program AND a.version=p.version
 AND a.kind='cashback' AND a.provenance='125:'||(pos->>'transactionHash')||':'||(pos->>'logIndex'));

CREATE PROCEDURE pnl.register_cashback(campaign text, policy text)
 LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 -- Publish registration and backfill together, excluding concurrent writers.
 LOCK TABLE indexer.indexer_accounting_fills, pnl.l18_awards IN SHARE ROW EXCLUSIVE MODE;
 INSERT INTO pnl.l18_cashback_programs VALUES(campaign,policy) ON CONFLICT DO NOTHING;
 IF FOUND THEN
  INSERT INTO pnl.l18_cashback_pending SELECT * FROM pnl.l18_cashback_candidates
   WHERE program=campaign AND version=policy;
 END IF;
END $$;
REVOKE ALL ON PROCEDURE pnl.register_cashback(text,text) FROM PUBLIC;

CREATE FUNCTION pnl.track_cashback_fill() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP <> 'INSERT' THEN
  DELETE FROM pnl.l18_cashback_pending WHERE source_fill_id=OLD.source_fill_id;
 END IF;
 IF TG_OP <> 'DELETE' THEN
  INSERT INTO pnl.l18_cashback_pending SELECT * FROM pnl.l18_cashback_candidates
   WHERE source_fill_id=NEW.source_fill_id;
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pnl.track_cashback_fill() FROM PUBLIC;
CREATE TRIGGER track_cashback_fill AFTER INSERT OR UPDATE OR DELETE
 ON indexer.indexer_accounting_fills FOR EACH ROW EXECUTE FUNCTION pnl.track_cashback_fill();

CREATE FUNCTION pnl.finish_cashback_fill() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 DELETE FROM pnl.l18_cashback_pending
 WHERE program=NEW.program AND version=NEW.version AND provenance=NEW.provenance;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION pnl.finish_cashback_fill() FROM PUBLIC;
CREATE TRIGGER finish_cashback_fill AFTER INSERT ON pnl.l18_awards
 FOR EACH ROW WHEN (NEW.kind='cashback') EXECUTE FUNCTION pnl.finish_cashback_fill();

GRANT SELECT ON pnl.l18_cashback_programs,pnl.l18_cashback_pending TO pnl_runtime;
