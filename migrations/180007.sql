-- Cashback of 2026-12-26: 5 awards, 2817761 raw USDL.
SET LOCAL search_path = "pnl", pg_catalog;
SET LOCAL arrears.list_sha256 = 'daab6208eabd361738eccf921acbffb2ae67d8015ca4dd1a03ceeae40ba0bee9';
CREATE TEMP TABLE arrears_named(identity text, raw numeric) ON COMMIT DROP;
INSERT INTO arrears_named VALUES
 ('cashback:87f89608d7a34e4c76e31bbb7c11fed81b096bcd1449d8c5c5fa73335e9e051f',1634269),
 ('cashback:a458b34467e1a926799230ca5a3ad7dd5ee5470cc20b03418437d5d6cf5e30c0',750000),
 ('cashback:f1b404802b0592fe37d7e5d02ca08e18033725346f9c49f91898333a23bf8022',151499),
 ('cashback:10509eff2e0fb016935803d52aa69109f4c14f67d8af78e21b206c93bd6ee4d8',58926),
 ('cashback:c15ce097172a313415e7c37eed1c1c6c8e5bfa79c042645bc58a8984692eec3b',223067);
-- The 180007 header supplies five (identity, raw) pairs and the SHA-256
-- of "identity raw" lines in byte order, separated by LF without a final LF.
-- The coordinator runs the header and this block in one transaction.
DO $named$
DECLARE
 earning_day constant date := date '2026-12-26';
 usdl constant text := '0x85fcd13735f4309833a503ee804ea32395851479';
 marker constant text := 'arrears:cashback:v2:2026-12-26:180007';
 digest_hex text;
 total numeric;
 fund l18_funding%ROWTYPE;
BEGIN
 IF NOT EXISTS (SELECT FROM l18_awards) THEN RETURN; END IF;

 SELECT sum(raw), encode(sha256(convert_to(
    string_agg(identity||' '||raw, E'\n' ORDER BY identity COLLATE "C"), 'UTF8')), 'hex')
 INTO total, digest_hex FROM arrears_named
 HAVING count(*)=5 AND count(DISTINCT identity)=5 AND count(raw)=5 AND min(raw)>0;
 IF NOT FOUND OR total<>2817761 THEN
  RAISE EXCEPTION 'named arrears: wrong list size or total' USING ERRCODE='AR101';
 END IF;
 IF digest_hex IS DISTINCT FROM current_setting('arrears.list_sha256',true) THEN
  RAISE EXCEPTION 'named arrears: checksum mismatch' USING ERRCODE='AR102';
 END IF;

 PERFORM pg_advisory_xact_lock(hashtextextended('reward-reserve:pnl',0));
 INSERT INTO l18_inbox(identity,digest) VALUES(marker,digest_hex) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN
  RAISE EXCEPTION 'named arrears: already posted' USING ERRCODE='AR103';
 END IF;

 -- Accrue takes its inbox key, then funding, before reading wallet usage
 -- or writing awards. Serialize both versions counted under the wallet cap.
 PERFORM FROM l18_funding WHERE program='cashback' AND version='v1'
  AND day=earning_day AND asset=usdl FOR UPDATE;
 SELECT * INTO fund FROM l18_funding WHERE program='cashback' AND version='v2'
  AND day=earning_day AND asset=usdl FOR UPDATE;
 IF NOT FOUND THEN
  RAISE EXCEPTION 'named arrears: missing funding' USING ERRCODE='AR104';
 END IF;
 IF fund.adapter<>'RewardPayout' THEN
  RAISE EXCEPTION 'named arrears: wrong adapter' USING ERRCODE='AR105';
 END IF;

 -- Exclude a concurrent freeze even if midnight passes during commit.
 PERFORM FROM l18_dispatch WHERE singleton FOR UPDATE;
 PERFORM FROM l18_awards w JOIN arrears_named n USING(identity)
  ORDER BY w.beneficiary,w.identity FOR UPDATE OF w;
 IF EXISTS (SELECT FROM arrears_named n LEFT JOIN l18_awards w USING(identity)
  WHERE w.identity IS NULL OR w.program<>'cashback' OR w.version<>'v2'
   OR w.day<>earning_day OR w.asset<>usdl OR w.kind<>'cashback'
   OR w.status<>'unfunded' OR w.payable<>0 OR w.eligible<>n.raw) THEN
  RAISE EXCEPTION 'named arrears: missing or changed award' USING ERRCODE='AR106';
 END IF;
 IF EXISTS (SELECT FROM arrears_named JOIN l18_awards w USING(identity)
  JOIN l18_batch_items i ON i.wallet=w.beneficiary AND i.programme=0
   AND i.period=earning_day-date '1970-01-01') THEN
  RAISE EXCEPTION 'named arrears: wallet already in payout' USING ERRCODE='AR107';
 END IF;
 IF total>least(fund.funded,fund.daily_cap)-fund.reserved THEN
  RAISE EXCEPTION 'named arrears: insufficient daily funding' USING ERRCODE='AR108';
 END IF;
 IF EXISTS (
  SELECT FROM arrears_named n JOIN l18_awards w USING(identity)
  GROUP BY w.beneficiary
  HAVING sum(n.raw)+(SELECT sum(a.payable) FROM l18_awards a
   WHERE a.program='cashback' AND a.version IN ('v1','v2') AND a.day=earning_day
    AND a.asset=usdl AND a.beneficiary=w.beneficiary)>fund.beneficiary_cap
 ) THEN
  RAISE EXCEPTION 'named arrears: beneficiary cap exceeded' USING ERRCODE='AR109';
 END IF;
 IF clock_timestamp() >= timestamptz '2026-12-27 00:00:00+00' THEN
  RAISE EXCEPTION 'named arrears: earning day closed' USING ERRCODE='AR110';
 END IF;
 IF EXISTS (SELECT FROM arrears_named n WHERE NOT EXISTS
  (SELECT FROM l18_outbox o WHERE o.identity='award:'||n.identity)) THEN
  RAISE EXCEPTION 'named arrears: missing award event' USING ERRCODE='AR111';
 END IF;

 UPDATE l18_funding SET reserved=reserved+total WHERE program='cashback'
  AND version='v2' AND day=earning_day AND asset=usdl;
 UPDATE l18_awards w SET payable=n.raw,status='funded' FROM arrears_named n WHERE w.identity=n.identity;
 INSERT INTO l18_entries(identity,asset,debit_account,credit_account,raw,rule_version,service_identity,provenance)
  SELECT w.identity,w.asset,'treasury_reserved:'||fund.treasury,'user_payable:'||w.beneficiary,
   n.raw,w.version,'arrears-posting',w.provenance
  FROM arrears_named n JOIN l18_awards w USING(identity) ORDER BY w.identity;
 INSERT INTO l18_outbox(identity,topic,payload)
  SELECT 'raise:'||n.identity,'reward.liability',o.payload||jsonb_build_object('payableRaw',n.raw::text,'status','funded')
  FROM arrears_named n JOIN l18_outbox o ON o.identity='award:'||n.identity ORDER BY o.sequence;
END $named$;
