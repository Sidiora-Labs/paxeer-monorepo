-- Apply as users_owner in one transaction. Freeze both sides during the
-- one-time reconciliation. Already delivered rows use the fast default.
LOCK TABLE users.security_audit_outbox, users.security_audit_delivery_receipts
    IN ACCESS EXCLUSIVE MODE;
ALTER TABLE users.security_audit_outbox
    ADD COLUMN delivery_pending boolean NOT NULL DEFAULT false;
UPDATE users.security_audit_outbox a SET delivery_pending = true
WHERE NOT EXISTS (
    SELECT FROM users.security_audit_delivery_receipts d WHERE d.audit_id = a.id
);
ALTER TABLE users.security_audit_outbox ALTER COLUMN delivery_pending SET DEFAULT true;
CREATE INDEX security_audit_pending ON users.security_audit_outbox (id)
    INCLUDE (created_at) WHERE delivery_pending;

-- Even a writer with table-wide INSERT cannot opt out of delivery.
CREATE FUNCTION users.queue_security_audit() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    NEW.delivery_pending := true;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION users.queue_security_audit() FROM PUBLIC;
CREATE TRIGGER queue_security_audit BEFORE INSERT ON users.security_audit_outbox
    FOR EACH ROW EXECUTE FUNCTION users.queue_security_audit();

-- Runtime roles have no UPDATE on the audit records. Only receipt insertion
-- may clear this bit, including receipts from gateways running the old SQL.
CREATE FUNCTION users.finish_security_audit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    UPDATE users.security_audit_outbox SET delivery_pending = false
        WHERE id = NEW.audit_id;
    RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION users.finish_security_audit() FROM PUBLIC;
CREATE TRIGGER finish_security_audit AFTER INSERT ON users.security_audit_delivery_receipts
    FOR EACH ROW EXECUTE FUNCTION users.finish_security_audit();
