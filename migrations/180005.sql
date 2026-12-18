-- Published events remain durable but cannot compete for the next handoff.
CREATE INDEX l18_outbox_pending ON pnl.l18_outbox (sequence) WHERE published_at IS NULL;

-- The dashboard resolves a sharer's codes, then counts their clicks and bindings.
CREATE INDEX l18_referrals_wallet ON pnl.referrals (lower(sharer_address), short_code);
CREATE INDEX l18_clicks_by_code ON pnl.l18_analytics (campaign, short_code) WHERE kind='click';
CREATE INDEX l18_referred_by ON pnl.l18_bindings (campaign, referrer) WHERE attribution='referred';
