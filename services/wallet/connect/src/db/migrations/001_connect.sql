CREATE TABLE IF NOT EXISTS connect_challenges (
  nonce text PRIMARY KEY,
  owner text NOT NULL,
  message text NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);
CREATE TABLE IF NOT EXISTS connect_pairings (
  id text PRIMARY KEY,
  owner text NOT NULL,
  source text NOT NULL CHECK (source IN ('paste','scan','deeplink','browser')),
  origin text,
  browser_session text,
  created_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS connect_proposals (
  id text PRIMARY KEY,
  pairing_id text NOT NULL REFERENCES connect_pairings(id),
  owner text NOT NULL,
  data jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS connect_sessions (
  topic text PRIMARY KEY,
  owner text NOT NULL,
  peer jsonb NOT NULL,
  origin text NOT NULL,
  origin_status text NOT NULL CHECK (origin_status IN ('verified','attested','unverified')),
  accounts jsonb NOT NULL,
  methods jsonb NOT NULL,
  data jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  last_used_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS connect_sessions_owner ON connect_sessions(owner);
CREATE TABLE IF NOT EXISTS connect_requests (
  id text PRIMARY KEY,
  topic text NOT NULL REFERENCES connect_sessions(topic),
  owner text NOT NULL,
  data jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  response jsonb,
  expires_at timestamptz NOT NULL,
  answered_at timestamptz
);
CREATE INDEX IF NOT EXISTS connect_requests_pending ON connect_requests(expires_at) WHERE status = 'pending';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='connect_requests'::regclass AND attname='delivered_at') THEN
    ALTER TABLE connect_requests ADD COLUMN delivered_at timestamptz;
    -- Previously completed requests must not be sent again when upgrading the schema.
    UPDATE connect_requests SET delivered_at=answered_at WHERE response IS NOT NULL;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS connect_requests_delivery ON connect_requests(answered_at)
  WHERE response IS NOT NULL AND delivered_at IS NULL;
CREATE TABLE IF NOT EXISTS connect_revocations (
  id bigserial PRIMARY KEY,
  topic text NOT NULL REFERENCES connect_sessions(topic),
  owner text NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS connect_events (
  sequence bigserial PRIMARY KEY,
  owner text NOT NULL,
  kind text NOT NULL,
  item_id text NOT NULL,
  data jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS connect_events_owner ON connect_events(owner, sequence);
