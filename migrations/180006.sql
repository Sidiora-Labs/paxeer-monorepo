-- Cashback of 2026-12-21 to 2026-12-25: 49 payments, 385195945 raw USDL.
SET LOCAL search_path = "pnl", pg_catalog;
SET LOCAL arrears.list_sha256 = '44262222f41be5f3f251e0abd6bfc3177a3026d90398f85e37738ee3c24556b1';
CREATE TEMP TABLE arrears_approved(day date, wallet text, raw numeric) ON COMMIT DROP;
INSERT INTO arrears_approved VALUES
 ('2026-12-21','0x0a845f5b6e80ad454781a9cc4988e9cc9a07a9a9',22147219),
 ('2026-12-21','0x34fdb1e3f99e747694256eb3f083fbed201732a1',9700000),
 ('2026-12-21','0x371e18a47c9c8426955c0e2ff1d12935a5ce8423',5836979),
 ('2026-12-21','0x42d59d050510fb089a3e91b9fe47f369694113b3',14592770),
 ('2026-12-21','0x4ceea5ad2eb7eaafee0a283f969ef24700c2cbce',561727),
 ('2026-12-21','0x73b454d9f574d5630cbe2d1326147fe7a05848a3',21904420),
 ('2026-12-21','0x826d0529c78a177d2b697d0996c94b471d7cc23d',25000000),
 ('2026-12-21','0xb6e2e48b19236c6f3e7eb85c8fd2e537ab9d6291',59748),
 ('2026-12-21','0xe61de61e9963d46e4dab837773dddd542c96e2a0',100137),
 ('2026-12-21','0xff257daa1d1ae4cd8d1b8c0aa9a3f61051296139',97000),
 ('2026-12-22','0x0b8d7866a5ead24720f12f05d6c05ec54aeb757c',4967000),
 ('2026-12-22','0x42d59d050510fb089a3e91b9fe47f369694113b3',1048787),
 ('2026-12-22','0xdabc4b1c8584b6752f1046961c4ed35ce06f8130',13077359),
 ('2026-12-23','0x0a845f5b6e80ad454781a9cc4988e9cc9a07a9a9',19873306),
 ('2026-12-23','0x0b8d7866a5ead24720f12f05d6c05ec54aeb757c',5238090),
 ('2026-12-23','0x133802eafb878ffa51fda7aa953f69d09062fb68',25000000),
 ('2026-12-23','0x26783552f02bd33338f84e793529c78d41ba1bf4',1987150),
 ('2026-12-23','0x371e18a47c9c8426955c0e2ff1d12935a5ce8423',14550000),
 ('2026-12-23','0x42d59d050510fb089a3e91b9fe47f369694113b3',4850000),
 ('2026-12-23','0x8691075411c79437c7f283434f604af0ded0c587',346595),
 ('2026-12-23','0xb6e2e48b19236c6f3e7eb85c8fd2e537ab9d6291',1093526),
 ('2026-12-23','0xb98c78e5470f4edd2d87df15b201c665e91f63d7',1108091),
 ('2026-12-23','0xdabc4b1c8584b6752f1046961c4ed35ce06f8130',2967300),
 ('2026-12-23','0xfecc4116866c6c2141a798fab295f78c2f9750e7',16557792),
 ('2026-12-23','0xff257daa1d1ae4cd8d1b8c0aa9a3f61051296139',6428150),
 ('2026-12-24','0x0a845f5b6e80ad454781a9cc4988e9cc9a07a9a9',25000000),
 ('2026-12-24','0x0bb3b182694b4b269f9f5083fe9ce1209c787ddd',106710),
 ('2026-12-24','0x34fdb1e3f99e747694256eb3f083fbed201732a1',14550000),
 ('2026-12-24','0x371e18a47c9c8426955c0e2ff1d12935a5ce8423',25000000),
 ('2026-12-24','0x42d59d050510fb089a3e91b9fe47f369694113b3',16588664),
 ('2026-12-24','0x4faa7b4ca7025f5906974cdec962b59a3796f960',225404),
 ('2026-12-24','0x97611ab28da4676a78dfc8a859b694ceef6bf6c0',8401237),
 ('2026-12-24','0xb6e2e48b19236c6f3e7eb85c8fd2e537ab9d6291',1153425),
 ('2026-12-24','0xb98c78e5470f4edd2d87df15b201c665e91f63d7',1977360),
 ('2026-12-24','0xdabc4b1c8584b6752f1046961c4ed35ce06f8130',1971200),
 ('2026-12-24','0xe61de61e9963d46e4dab837773dddd542c96e2a0',97000),
 ('2026-12-24','0xfecc4116866c6c2141a798fab295f78c2f9750e7',4929000),
 ('2026-12-25','0x0a845f5b6e80ad454781a9cc4988e9cc9a07a9a9',25000000),
 ('2026-12-25','0x0beafbac715cd1bcc8420f517b92d6821b5ae1f3',12125),
 ('2026-12-25','0x371e18a47c9c8426955c0e2ff1d12935a5ce8423',25000000),
 ('2026-12-25','0x3bb0b0d4b4ba82e496cab3ce19ade301acd7ac35',12125),
 ('2026-12-25','0x42d59d050510fb089a3e91b9fe47f369694113b3',125281),
 ('2026-12-25','0x4faa7b4ca7025f5906974cdec962b59a3796f960',3170867),
 ('2026-12-25','0x5dc92f263181dfe127e311bbaf4e94d83a12cc95',14550),
 ('2026-12-25','0x8fbf48c1eeba0c94bec7a02c6260d5c50cee093a',12125),
 ('2026-12-25','0xb6e2e48b19236c6f3e7eb85c8fd2e537ab9d6291',2328),
 ('2026-12-25','0xdabc4b1c8584b6752f1046961c4ed35ce06f8130',9402363),
 ('2026-12-25','0xe61de61e9963d46e4dab837773dddd542c96e2a0',213707),
 ('2026-12-25','0xfecc4116866c6c2141a798fab295f78c2f9750e7',3137328);
-- One-time posting: raise cashback awards that were written while the reserve
-- was empty, within the caps that would have applied. It runs as the owner of
-- schema pnl; pnl_runtime has no UPDATE on l18_awards.payable.
-- Both versions of the cashback programme share one limit a person and a day;
-- each version keeps its own funding row, which its awards are paid from.
--
-- The statements before it, in the same transaction, fill
--   CREATE TEMP TABLE arrears_approved(day date, wallet text, raw numeric) ON COMMIT DROP
-- with the approved list and set arrears.list_sha256 to the checksum that was
-- approved: sha256 of the lines "day wallet raw", ordered by day and wallet.
-- The posting computes the same list itself and raises an exception, writing
-- nothing, unless both are equal to the last raw unit.
--
-- The schema tool reports a refusal by its code only:
--   AR001 not the named list       AR002 these days are already posted
--   AR003 a day is not over        AR004 computed list differs
--   AR005 terms or funding missing
DO $arrears$
DECLARE
 usdl constant text := '0x85fcd13735f4309833a503ee804ea32395851479';
 day_total constant numeric := 100000000; -- what the reserve allotted cashback a day
 marker text;
 sum text;
 first date;
 last date;
 d record;
 a record;
 model l18_funding%ROWTYPE;
 fund l18_funding%ROWTYPE;
 own jsonb;   -- the day's funding rows by version
 room numeric;
 spent jsonb; -- what the posting takes from each version
 v text;
 used jsonb;
 had numeric;
 pay numeric;
 wrong text;
BEGIN
 -- A new database has no awards at all, so nothing is owed there.
 IF NOT EXISTS(SELECT 1 FROM l18_awards) THEN RETURN; END IF;
 SELECT min(day), max(day), encode(sha256(convert_to(string_agg(day||' '||wallet||' '||raw, E'\n' ORDER BY day,wallet),'UTF8')),'hex')
  INTO first, last, sum FROM arrears_approved;
 IF sum IS DISTINCT FROM current_setting('arrears.list_sha256',true) OR first IS NULL THEN
  RAISE EXCEPTION 'arrears: not the named list: %', coalesce(sum,'empty') USING ERRCODE='AR001';
 END IF;
 -- The same lock the service takes before it draws a day from the reserve.
 PERFORM pg_advisory_xact_lock(hashtextextended('reward-reserve:pnl',0));
 IF EXISTS(SELECT 1 FROM l18_entries e JOIN l18_awards w USING(identity)
  WHERE e.service_identity='arrears-posting' AND w.day IN (SELECT day FROM arrears_approved)) THEN
  RAISE EXCEPTION 'arrears: these days are already posted' USING ERRCODE='AR002';
 END IF;
 marker := 'arrears:cashback:'||first||':'||last;
 INSERT INTO l18_inbox(identity,digest)
  VALUES(marker, sum);

 -- Treasury, adapter and caps are those of the last day the reserve paid.
 SELECT * INTO model FROM l18_funding
  WHERE program='cashback' AND version IN ('v1','v2') AND asset=usdl AND day<first ORDER BY day DESC,version DESC LIMIT 1;
 IF NOT FOUND OR model.adapter<>'RewardPayout' THEN RAISE EXCEPTION 'arrears: no paid day to take the terms from' USING ERRCODE='AR005'; END IF;

 CREATE TEMP TABLE arrears_raise(identity text PRIMARY KEY, version text, day date, wallet text, raw numeric, treasury text) ON COMMIT DROP;
 FOR d IN SELECT DISTINCT day FROM arrears_approved ORDER BY day LOOP
  SELECT coalesce(jsonb_object_agg(f.version,to_jsonb(f)),'{}') INTO own FROM (SELECT * FROM l18_funding
   WHERE program='cashback' AND version IN ('v1','v2') AND asset=usdl AND day=d.day ORDER BY version FOR UPDATE) f;
  -- An open day can still get its own funding row and more awards.
  IF own='{}' AND d.day >= (clock_timestamp() AT TIME ZONE 'UTC')::date THEN RAISE EXCEPTION 'arrears: day % is not over', d.day USING ERRCODE='AR003'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_each(own) x WHERE x.value->>'adapter'<>'RewardPayout') THEN RAISE EXCEPTION 'arrears: day % is funded for another adapter', d.day USING ERRCODE='AR005'; END IF;
  SELECT coalesce(jsonb_object_agg(beneficiary,p),'{}') INTO used FROM (
   SELECT beneficiary, sum(payable) p FROM l18_awards
    WHERE program='cashback' AND version IN ('v1','v2') AND asset=usdl AND day=d.day GROUP BY beneficiary) x;
  spent := '{}';
  -- First come, first served, in the order the awards were first posted.
  FOR a IN SELECT w.identity,w.version,w.beneficiary,w.eligible FROM l18_awards w JOIN l18_outbox o ON o.identity='award:'||w.identity
   WHERE w.program='cashback' AND w.version IN ('v1','v2') AND w.asset=usdl AND w.day=d.day AND w.kind='cashback'
    AND w.status='unfunded' AND w.payable=0 AND w.eligible>0
    -- A wallet is paid once a day; a second payment would never be sent.
    AND NOT EXISTS(SELECT 1 FROM l18_batch_items i WHERE i.programme=0 AND i.period=w.day-date '1970-01-01' AND i.wallet=w.beneficiary)
   ORDER BY o.sequence FOR UPDATE OF w
  LOOP
   -- A day without any row has one total for both versions; a day with rows
   -- gives only what the award's own row has left.
   IF own='{}' THEN
    fund := model;
    room := least(day_total, model.daily_cap)-(SELECT coalesce(sum(value::numeric),0) FROM jsonb_each_text(spent));
   ELSE
    CONTINUE WHEN NOT own ? a.version;
    fund := jsonb_populate_record(NULL::l18_funding, own->a.version);
    room := least(fund.funded, fund.daily_cap)-fund.reserved-coalesce((spent->>a.version)::numeric,0);
   END IF;
   had := coalesce((used->>a.beneficiary)::numeric,0);
   pay := least(a.eligible, fund.beneficiary_cap-had, room);
   CONTINUE WHEN pay<=0;
   INSERT INTO arrears_raise VALUES(a.identity,a.version,d.day,a.beneficiary,pay,fund.treasury);
   used := used||jsonb_build_object(a.beneficiary,had+pay);
   spent := spent||jsonb_build_object(a.version,coalesce((spent->>a.version)::numeric,0)+pay);
  END LOOP;
  FOR v,pay IN SELECT key,value::numeric FROM jsonb_each_text(spent) ORDER BY key LOOP
   IF own ? v THEN
    UPDATE l18_funding SET reserved=reserved+pay WHERE program='cashback' AND version=v AND asset=usdl AND day=d.day;
    CONTINUE;
   END IF;
   INSERT INTO l18_funding(program,version,day,asset,treasury,adapter,proof,funded,reserved,daily_cap,beneficiary_cap)
    VALUES('cashback',v,d.day,usdl,model.treasury,model.adapter,marker||':'||d.day||':'||v,pay,pay,model.daily_cap,model.beneficiary_cap);
   INSERT INTO l18_outbox(identity,topic,payload) VALUES('fund:'||marker||':'||d.day||':'||v,'reward.funding',jsonb_build_object(
    'program','cashback','version',v,'day',d.day,'asset',usdl,'treasury',model.treasury,'adapter',model.adapter,'proof',marker||':'||d.day||':'||v,
    'fundedRaw',pay::text,'dailyCapRaw',model.daily_cap::text,'beneficiaryCapRaw',model.beneficiary_cap::text));
  END LOOP;
 END LOOP;

 SELECT string_agg(format('%s %s approved %s computed %s',day,wallet,coalesce(p.raw,0),coalesce(c.raw,0)),'; ' ORDER BY day,wallet) INTO wrong
  FROM (SELECT day,wallet,sum(raw) raw FROM arrears_approved GROUP BY day,wallet) p
  FULL JOIN (SELECT day,wallet,sum(raw) raw FROM arrears_raise GROUP BY day,wallet) c USING(day,wallet)
  WHERE p.raw IS DISTINCT FROM c.raw;
 IF wrong IS NOT NULL THEN RAISE EXCEPTION 'arrears: not the approved list: %', wrong USING ERRCODE='AR004'; END IF;

 UPDATE l18_awards w SET payable=r.raw, status='funded' FROM arrears_raise r WHERE w.identity=r.identity;
 INSERT INTO l18_entries(identity,asset,debit_account,credit_account,raw,rule_version,service_identity,provenance)
  SELECT w.identity,w.asset,'treasury_reserved:'||r.treasury,'user_payable:'||w.beneficiary,r.raw,w.version,'arrears-posting',w.provenance
  FROM arrears_raise r JOIN l18_awards w USING(identity) ORDER BY w.day,w.identity;
 INSERT INTO l18_outbox(identity,topic,payload)
  SELECT 'raise:'||r.identity,'reward.liability',o.payload||jsonb_build_object('payableRaw',r.raw::text,'status','funded')
  FROM arrears_raise r JOIN l18_outbox o ON o.identity='award:'||r.identity ORDER BY o.sequence;
END $arrears$;
