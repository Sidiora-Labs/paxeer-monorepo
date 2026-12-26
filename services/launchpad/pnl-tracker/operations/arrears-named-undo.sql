-- As pnl owner in a single transaction, before any of these awards enters a batch.
SET LOCAL search_path = "pnl", pg_catalog;
CREATE TEMP TABLE arrears_named(identity text, raw numeric) ON COMMIT DROP;
INSERT INTO arrears_named VALUES
 ('cashback:87f89608d7a34e4c76e31bbb7c11fed81b096bcd1449d8c5c5fa73335e9e051f',1634269),
 ('cashback:a458b34467e1a926799230ca5a3ad7dd5ee5470cc20b03418437d5d6cf5e30c0',750000),
 ('cashback:f1b404802b0592fe37d7e5d02ca08e18033725346f9c49f91898333a23bf8022',151499),
 ('cashback:10509eff2e0fb016935803d52aa69109f4c14f67d8af78e21b206c93bd6ee4d8',58926),
 ('cashback:c15ce097172a313415e7c37eed1c1c6c8e5bfa79c042645bc58a8984692eec3b',223067);
DO $undo$
DECLARE
 marker constant text := 'arrears:cashback:v2:2026-12-26:180007';
 usdl constant text := '0x85fcd13735f4309833a503ee804ea32395851479';
 digest_hex text;
 total numeric;
 fund l18_funding%ROWTYPE;
BEGIN
 IF NOT EXISTS (SELECT FROM l18_awards) THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('reward-reserve:pnl',0));
 SELECT sum(raw), encode(sha256(convert_to(
    string_agg(identity||' '||raw, E'\n' ORDER BY identity COLLATE "C"), 'UTF8')), 'hex')
 INTO total, digest_hex FROM arrears_named;
 INSERT INTO l18_inbox(identity,digest)
  SELECT marker||':undone',digest FROM l18_inbox WHERE identity=marker AND digest=digest_hex
  ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN
  RAISE EXCEPTION 'named arrears: no matching posting to undo' USING ERRCODE='AR112';
 END IF;

 SELECT * INTO fund FROM l18_funding WHERE program='cashback' AND version='v2'
  AND day=date '2026-12-26' AND asset=usdl FOR UPDATE;
 IF NOT FOUND OR fund.reserved<total THEN
  RAISE EXCEPTION 'named arrears: missing reservation' USING ERRCODE='AR113';
 END IF;
 PERFORM FROM l18_dispatch WHERE singleton FOR UPDATE;
 PERFORM FROM l18_awards w JOIN arrears_named USING(identity)
  ORDER BY w.beneficiary,w.identity FOR UPDATE OF w;
 IF EXISTS (SELECT FROM l18_batch_members m JOIN arrears_named n ON n.identity=m.award_id) THEN
  RAISE EXCEPTION 'named arrears: payout already carries award' USING ERRCODE='AR114';
 END IF;
 IF EXISTS (SELECT FROM arrears_named n WHERE NOT EXISTS (
  SELECT FROM l18_awards w JOIN l18_entries e USING(identity)
   JOIN l18_outbox o ON o.identity='raise:'||w.identity
  WHERE w.identity=n.identity AND w.program='cashback' AND w.version='v2'
   AND w.day=fund.day AND w.asset=usdl AND w.kind='cashback'
   AND w.status='funded' AND w.payable=n.raw AND w.eligible=n.raw
   AND e.service_identity='arrears-posting' AND e.raw=n.raw AND e.asset=usdl
   AND e.debit_account='treasury_reserved:'||fund.treasury
   AND e.credit_account='user_payable:'||w.beneficiary)) THEN
  RAISE EXCEPTION 'named arrears: posted award changed' USING ERRCODE='AR115';
 END IF;

 UPDATE l18_funding SET reserved=reserved-total WHERE program='cashback'
  AND version='v2' AND day=fund.day AND asset=usdl;
 UPDATE l18_awards w SET payable=0,status='unfunded' FROM arrears_named n WHERE w.identity=n.identity;
 INSERT INTO l18_entries(identity,asset,debit_account,credit_account,raw,rule_version,service_identity,provenance)
  SELECT e.identity,e.asset,e.credit_account,e.debit_account,e.raw,e.rule_version,'arrears-undo',e.provenance
  FROM l18_entries e JOIN arrears_named USING(identity) WHERE e.service_identity='arrears-posting' ORDER BY e.sequence;
 INSERT INTO l18_outbox(identity,topic,payload)
  SELECT 'unraise:'||n.identity,'reward.liability',o.payload||'{"payableRaw":"0","status":"unfunded"}'
  FROM arrears_named n JOIN l18_outbox o ON o.identity='raise:'||n.identity ORDER BY o.sequence;
END $undo$;
