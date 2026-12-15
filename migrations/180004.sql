CREATE TABLE pnl.l18_reward_cursor (
 program text NOT NULL, version text NOT NULL,
 last_source text NOT NULL DEFAULT '', last_deferred text NOT NULL DEFAULT '',
 ready boolean NOT NULL DEFAULT false,
 PRIMARY KEY (program, version)
);

-- The work key is event provenance for cashback and the referred wallet
-- for referral. Only the earliest eligible referral per wallet is needed.
CREATE TABLE pnl.l18_reward_pending (
 program text NOT NULL, version text NOT NULL, kind text NOT NULL,
 work_key text NOT NULL, source_id text NOT NULL, trader text NOT NULL,
 height numeric(20) NOT NULL, tx_index bigint NOT NULL,
 tx_hash text NOT NULL, log_index bigint NOT NULL, unpriced boolean NOT NULL,
 PRIMARY KEY (program, version, kind, work_key)
);
CREATE INDEX l18_reward_ready ON pnl.l18_reward_pending
 (program, version, height, tx_index, log_index) WHERE kind='cashback' AND NOT unpriced;
CREATE INDEX l18_reward_retry ON pnl.l18_reward_pending
 (program, version, source_id) WHERE kind='cashback' AND unpriced;

CREATE INDEX l18_cashback_event ON pnl.l18_awards
 (program, version, provenance) WHERE kind='cashback';
CREATE INDEX l18_referral_wallet ON pnl.l18_awards
 (program, version, referred) WHERE kind='referral';
