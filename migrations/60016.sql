CREATE INDEX delivery_unpublished ON indexer.delivery_outbox
 (subject,created_at) WHERE state<>'published';
