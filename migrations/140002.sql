-- Also covers the transfers_token_fkey referencing side.
CREATE INDEX transfers_token ON stats_transfer_holdings.transfers (token);
