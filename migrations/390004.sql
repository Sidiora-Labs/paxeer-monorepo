CREATE INDEX metadata_publication_pool ON metadata.metadata_publication_intents_v3 (pool);
CREATE INDEX metadata_rejected_assets ON metadata.assets (id) WHERE state = 'REJECTED';
CREATE INDEX metadata_rejected_details ON metadata.asset_details_v2 (rejected_until, asset_id)
    WHERE rejected_until IS NOT NULL AND NOT investigation_hold;
CREATE INDEX metadata_rejected_accounts ON metadata.account_assets_v2 (rejected_until, id)
    WHERE state = 'REJECTED' AND NOT investigation_hold;
CREATE INDEX metadata_account_assets_by_owner ON metadata.account_assets_v2 (owner_wallet, deletion_id);
-- The gateway also checks for denied copies in other pools.
CREATE INDEX metadata_assets_hash ON metadata.assets (hash);
