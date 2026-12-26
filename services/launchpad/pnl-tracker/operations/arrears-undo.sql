-- Way back of arrears.sql for as long as none of its awards is in a payout
-- batch: the awards read unfunded again, the ledger gets the opposite entries.
-- The caller opens the transaction and sets arrears.first and arrears.last.
-- Money that a batch already carries cannot be taken back; the script refuses.
DO $undo$
DECLARE
 marker constant text := 'arrears:cashback:'||current_setting('arrears.first')||':'||current_setting('arrears.last');
BEGIN
 IF NOT EXISTS(SELECT 1 FROM l18_awards) THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('reward-reserve:pnl',0));
 CREATE TEMP TABLE arrears_undo ON COMMIT DROP AS
  SELECT w.identity FROM l18_awards w JOIN l18_entries e USING(identity)
  WHERE e.service_identity='arrears-posting' AND w.day BETWEEN current_setting('arrears.first')::date AND current_setting('arrears.last')::date;
 PERFORM 1 FROM l18_awards JOIN arrears_undo USING(identity) ORDER BY identity FOR UPDATE OF l18_awards;
 IF NOT EXISTS(SELECT 1 FROM l18_inbox WHERE identity=marker) OR NOT EXISTS(SELECT 1 FROM arrears_undo) THEN RAISE EXCEPTION 'arrears: nothing to take back' USING ERRCODE='AR006'; END IF;
 IF EXISTS(SELECT 1 FROM l18_batch_members m JOIN arrears_undo u ON u.identity=m.award_id)
  OR EXISTS(SELECT 1 FROM l18_awards JOIN arrears_undo USING(identity) WHERE status<>'funded') THEN RAISE EXCEPTION 'arrears: a payout already carries these awards' USING ERRCODE='AR007'; END IF;
 INSERT INTO l18_inbox(identity,digest) SELECT marker||':undone',digest FROM l18_inbox WHERE identity=marker;
 INSERT INTO l18_entries(identity,asset,debit_account,credit_account,raw,rule_version,service_identity,provenance)
  SELECT identity,asset,credit_account,debit_account,raw,rule_version,'arrears-undo',provenance
  FROM l18_entries JOIN arrears_undo USING(identity) WHERE service_identity='arrears-posting' ORDER BY sequence;
 UPDATE l18_funding f SET reserved=f.reserved-x.raw FROM (
  SELECT w.version,w.day,sum(w.payable) raw FROM l18_awards w JOIN arrears_undo USING(identity) GROUP BY w.version,w.day) x
  WHERE f.program='cashback' AND f.version=x.version AND f.asset='0x85fcd13735f4309833a503ee804ea32395851479' AND f.day=x.day;
 UPDATE l18_awards w SET payable=0, status='unfunded' FROM arrears_undo u WHERE w.identity=u.identity;
 INSERT INTO l18_outbox(identity,topic,payload)
  SELECT 'unraise:'||u.identity,'reward.liability',o.payload||'{"payableRaw":"0","status":"unfunded"}'
  FROM arrears_undo u JOIN l18_outbox o ON o.identity='award:'||u.identity ORDER BY o.sequence;
END $undo$;
