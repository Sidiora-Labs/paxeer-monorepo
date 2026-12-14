SET LOCAL search_path = "pnl", pg_catalog;

-- Keep the legacy one-award intent constraints intact. In the contract lane
-- the transaction belongs to a batch, the receipt to an item, and any number
-- of awards can reference that item. No rewrite of historical payments.
CREATE TABLE IF NOT EXISTS l18_batches (
 digest text PRIMARY KEY, contract text NOT NULL, signer text NOT NULL,
 chain_id bigint NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 settled_at timestamptz, reason text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS l18_open_batches ON l18_batches(created_at) WHERE settled_at IS NULL;
CREATE TABLE IF NOT EXISTS l18_batch_sends (
 tx_hash text PRIMARY KEY, batch text NOT NULL REFERENCES l18_batches(digest),
 nonce bigint NOT NULL, submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 result text NOT NULL DEFAULT 'prepared'
);
CREATE INDEX IF NOT EXISTS l18_batch_sends_order ON l18_batch_sends(batch,submitted_at DESC);
CREATE TABLE IF NOT EXISTS l18_batch_items (
 item_id text PRIMARY KEY, batch text NOT NULL REFERENCES l18_batches(digest),
 position integer NOT NULL CHECK(position BETWEEN 0 AND 199),
 programme smallint NOT NULL CHECK(programme IN (0,1)), period bigint NOT NULL,
 wallet text NOT NULL, raw numeric(78,0) NOT NULL CHECK(raw>0),
 paid_tx text, receipt_identity text UNIQUE, UNIQUE(batch,position),
 UNIQUE(programme,period,wallet)
);
CREATE TABLE IF NOT EXISTS l18_batch_members (
 award_id text PRIMARY KEY REFERENCES l18_awards(identity),
 item_id text NOT NULL REFERENCES l18_batch_items(item_id),
 raw numeric(78,0) NOT NULL CHECK(raw>0)
);
CREATE INDEX IF NOT EXISTS l18_batch_members_item ON l18_batch_members(item_id);
CREATE TABLE IF NOT EXISTS l18_dispatch (
 singleton boolean PRIMARY KEY CHECK(singleton), reason text NOT NULL,
 retry_at timestamptz NOT NULL DEFAULT now(), deferred bigint NOT NULL DEFAULT 0
);
INSERT INTO l18_dispatch(singleton,reason) VALUES(true,'paused') ON CONFLICT DO NOTHING;
