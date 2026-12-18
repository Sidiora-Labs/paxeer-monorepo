-- Seek either side of the current lease per recent token. A noncanonical
-- partition cannot prove its own pair is bound. Fence tokens are positive.
CREATE INDEX inventory_l16_rebind ON pnl.inventory_l16_baselines
 (consumer_id, projection_generation, source_stream, token,
  (CASE WHEN partition='125:'||wallet||':'||token THEN source_epoch ELSE 0 END),
  source_owner, wallet);

CREATE INDEX inventory_l16_baseline_uses_digest ON pnl.inventory_l16_baseline_uses (baseline_digest);
CREATE INDEX inventory_l16_live_owners_snapshot ON pnl.inventory_l16_live_owners_v1 (accepted_snapshot);
CREATE INDEX inventory_l16_active_snapshot ON pnl.inventory_l16_active_v2 (generation, partition, snapshot_digest);

-- Prefix lookups must work even with a generic plan and a non-C database locale.
CREATE INDEX inventory_l16_effects_prefix ON pnl.inventory_l16_effects USING spgist (partition);
CREATE INDEX inventory_l16_inbox_prefix ON pnl.inventory_l16_inbox USING spgist (partition);
CREATE INDEX inventory_l16_active_prefix ON pnl.inventory_l16_active_v2 USING spgist (partition);
CREATE INDEX inventory_l16_quarantine_prefix ON pnl.inventory_l16_quarantine_v2 USING spgist (partition);

-- Trade pages seek by wallet, optionally by pool, then in response order.
CREATE INDEX user_trades_wallet_page ON pnl.user_trades (user_address, block_timestamp DESC, id DESC);
CREATE INDEX user_trades_pool_page ON pnl.user_trades (user_address, pool_address, block_timestamp DESC, id DESC);
