-- The coordinator's concurrent index plans cannot express partial predicates.
-- Bound the write pause for both builds together by failing a slow migration.
SET LOCAL statement_timeout = '2s';
CREATE INDEX indexer_token_transfers_to_address
    ON indexer.indexer_token_transfers (to_address) WHERE chain_id = 125;
CREATE INDEX indexer_token_transfers_from_address
    ON indexer.indexer_token_transfers (from_address) WHERE chain_id = 125;
