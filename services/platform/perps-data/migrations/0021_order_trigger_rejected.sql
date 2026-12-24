-- OrderTriggerRejected is a fact row for a refused attached trigger. The
-- existing order_type column stores whether it was take-profit or stop-loss.
ALTER TABLE perps.order_events DROP CONSTRAINT order_events_kind_check;
ALTER TABLE perps.order_events ADD CONSTRAINT order_events_kind_check
    CHECK (kind IN ('placed', 'trigger_rejected', 'options', 'cancelled', 'expired', 'triggered', 'executed'));
