-- Support parent checks, wallet listings and latest-session lookups.
CREATE INDEX identity_refresh_session ON users.identity_refresh (session_id);
CREATE INDEX identity_challenges_account ON users.identity_challenges (account_id);
CREATE INDEX identity_challenges_link ON users.identity_challenges (link_id);
CREATE INDEX identity_outbox_account ON users.identity_outbox (account_id);
CREATE INDEX identity_sessions_account ON users.identity_sessions (account_id, issued_at DESC);
CREATE INDEX identity_wallet_links_account ON users.identity_wallet_links (account_id, link_id);
CREATE INDEX identity_tickets_session ON users.identity_tickets (session_id);
CREATE INDEX identity_pending_links ON users.identity_wallet_links (link_id) WHERE state = 'pending';
