-- The epoch guard stops writing a lock on the control row it reads.
-- These functions carry the same text as deploy/launchpad/production/recovery/epoch.sql.
-- Called in SAME transaction as every authoritative write or durable inbox effect.
-- The plain read holds ACCESS SHARE on recovery_control until the guarded
-- transaction commits/rolls back; every activation takes ACCESS EXCLUSIVE on
-- the table first, so a cutover waits for every guarded transaction in flight
-- and a guard arriving during a cutover waits for it. The function must stay
-- VOLATILE: its read then takes a fresh snapshot after the table lock is held
-- and sees a cutover that committed while it waited. A repeatable read or
-- serializable snapshot can predate a cutover, so those transactions keep the
-- row lock, which refuses a row changed after their snapshot.
CREATE OR REPLACE FUNCTION "recovery".assert_epoch(wanted bigint, wanted_region text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE current_epoch bigint; current_region text;
BEGIN
 IF current_setting('transaction_isolation') IN ('read committed','read uncommitted') THEN
  SELECT epoch,region INTO current_epoch,current_region FROM "recovery".recovery_control WHERE singleton;
 ELSE
  BEGIN
   SELECT epoch,region INTO current_epoch,current_region FROM "recovery".recovery_control WHERE singleton FOR SHARE;
  EXCEPTION WHEN serialization_failure THEN
   RAISE EXCEPTION 'stale restoration epoch or region' USING ERRCODE='55000';
  END;
 END IF;
 IF NOT FOUND OR wanted IS DISTINCT FROM current_epoch OR wanted_region IS DISTINCT FROM current_region THEN
  RAISE EXCEPTION 'stale restoration epoch or region' USING ERRCODE='55000';
 END IF;
END $$;
-- Every activation bounds its wait for the control table lock to one second
-- (lock_timeout, set for the rest of the activating transaction): while it
-- waits, every later guard and every plain reader of recovery_control queue
-- behind it. When the lock is not granted in time the activation fails with
-- SQLSTATE 55P03 and changes nothing; the caller retries it.
-- Coordinator-only. Digest proves a pinned external fence record exists, NOT its validity.
-- The orchestrator must independently verify provider/network/credential revocations.
CREATE OR REPLACE FUNCTION "recovery".activate(proposal text, authenticated_actor text) RETURNS bigint
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE c "recovery".recovery_control%ROWTYPE; p "recovery".recovery_proposals%ROWTYPE;
BEGIN
 PERFORM set_config('lock_timeout','1000',true);
 LOCK TABLE "recovery".recovery_control IN ACCESS EXCLUSIVE MODE;
 SELECT * INTO c FROM "recovery".recovery_control WHERE singleton FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'missing restoration authority'; END IF;
 SELECT * INTO p FROM "recovery".recovery_proposals WHERE proposal_id=proposal FOR UPDATE;
 IF NOT FOUND OR p.state <> 'validated' OR p.fence_proof_sha256 IS NULL OR
    p.actor IS DISTINCT FROM authenticated_actor OR length(authenticated_actor)=0 OR
    p.expected_epoch <> c.epoch OR p.revision <= c.revision OR p.next_region = c.region THEN
  RAISE EXCEPTION 'invalid recovery activation' USING ERRCODE='55000';
 END IF;
 UPDATE "recovery".recovery_control SET epoch=c.epoch+1,region=p.next_region,revision=p.revision,
   checkpoint_sha256=p.checkpoint_sha256 WHERE singleton;
 UPDATE "recovery".recovery_proposals SET state='activated' WHERE proposal_id=proposal;
 INSERT INTO "recovery".recovery_audit(proposal_id,state,actor,revision,epoch,region,checkpoint_sha256,fence_proof_sha256)
 VALUES(proposal,'activated',authenticated_actor,p.revision,c.epoch+1,p.next_region,p.checkpoint_sha256,p.fence_proof_sha256);
 RETURN c.epoch+1;
END $$;
CREATE OR REPLACE FUNCTION "recovery".activate_fenced_v2(proposal text, authenticated_actor text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE c "recovery".recovery_control%ROWTYPE; p "recovery".recovery_proposals%ROWTYPE;
BEGIN
 PERFORM set_config('lock_timeout','1000',true);
 LOCK TABLE "recovery".recovery_control IN ACCESS EXCLUSIVE MODE;
 SELECT * INTO c FROM "recovery".recovery_control WHERE singleton FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'missing restoration authority' USING ERRCODE='55000'; END IF;
 SELECT * INTO p FROM "recovery".recovery_proposals WHERE proposal_id=proposal FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM "recovery".recovery_broker_fences f
     WHERE f.proposal_id=p.proposal_id AND f.expected_epoch=c.epoch AND f.region=c.region
      AND f.revision=p.revision AND f.actor=authenticated_actor AND f.state='verified'
      AND f.proof_sha256=p.fence_proof_sha256
      AND f.verified_at >= clock_timestamp()-interval '5 minutes') THEN
  RAISE EXCEPTION 'actual broker epoch fence required' USING ERRCODE='55000';
 END IF;
 RETURN "recovery".activate(proposal,authenticated_actor);
END $$;
