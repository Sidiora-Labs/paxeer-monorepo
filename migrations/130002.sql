-- The publisher orders unpublished rows by event_id, including locked batches.
CREATE INDEX outbox_unpublished ON stats.outbox (event_id) WHERE NOT published;
CREATE INDEX accounting_frozen ON stats.accounting_pool_fences (pool) WHERE frozen;
CREATE INDEX trade_facts_window ON stats.trade_facts (projection_version, block_timestamp, pool);
CREATE INDEX pool_transactions_window ON stats.pool_transactions (pool_address, block_timestamp);
