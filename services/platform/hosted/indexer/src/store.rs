//! The durable decoded store: one `SQLite` file, written only in whole units.
//!
//! A unit is one `LayerX` batch or one Paxeer block. Its transfers, events,
//! assets, accounts, chain link and cursor advance are committed in a single
//! transaction, so a crash leaves the store at the previous unit boundary and
//! restart resumes from the durable cursor. Rollback deletes every row above
//! a fork point's boundary in one transaction.
//!
//! Asset and account projections are derived from per-unit observation
//! records, so rollback drops the orphaned observations and recomputes each
//! affected projection from the surviving canonical units. Operator-declared
//! assets carry their own configured provenance and are never rolled back.

use std::path::Path;
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension as _, Row, TransactionBehavior};
use serde_json::{json, Value};

use crate::chains::{ChainRecord, ChainRow, ChainTransaction};
use crate::IndexError;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS chains(
    id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, operator TEXT NOT NULL,
    status TEXT NOT NULL, chain_id INTEGER NOT NULL, created_height INTEGER NOT NULL,
    bond TEXT NOT NULL, gas_allowance INTEGER NOT NULL, byte_allowance INTEGER NOT NULL,
    fee_share_bps INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chain_registry_events(
    source_chain TEXT NOT NULL, position INTEGER NOT NULL, ordinal INTEGER NOT NULL,
    data TEXT NOT NULL, PRIMARY KEY(source_chain, position, ordinal)
);
CREATE TABLE IF NOT EXISTS chain_transactions(
    source_chain TEXT NOT NULL, position INTEGER NOT NULL, tx_id TEXT NOT NULL,
    chain TEXT NOT NULL, gas_used INTEGER NOT NULL,
    PRIMARY KEY(source_chain, tx_id)
);
CREATE INDEX IF NOT EXISTS chain_transactions_chain ON chain_transactions(chain, position);
CREATE TABLE IF NOT EXISTS chain_activity(
    chain TEXT PRIMARY KEY, tx_count INTEGER NOT NULL,
    gas_used INTEGER NOT NULL, last_height INTEGER NOT NULL
);
INSERT OR IGNORE INTO chain_activity(chain, tx_count, gas_used, last_height)
    SELECT tx.chain, COUNT(*), SUM(tx.gas_used), MAX(tx.position)
    FROM chain_transactions tx JOIN chains ON tx.chain = 'pax:' || chains.id
    GROUP BY tx.chain;
CREATE TABLE IF NOT EXISTS accounts(
    chain TEXT NOT NULL,
    account TEXT NOT NULL,
    first_seen INTEGER NOT NULL,
    last_seen INTEGER NOT NULL,
    PRIMARY KEY(chain, account)
);
CREATE TABLE IF NOT EXISTS assets(
    asset TEXT PRIMARY KEY,
    chain TEXT NOT NULL,
    kind TEXT NOT NULL,
    address TEXT,
    denom TEXT,
    first_seen INTEGER NOT NULL,
    metadata_json TEXT NOT NULL,
    configured INTEGER NOT NULL DEFAULT 0,
    configured_metadata_json TEXT,
    observed_chain TEXT,
    observed_position INTEGER
);
CREATE INDEX IF NOT EXISTS assets_address ON assets(address);
CREATE TABLE IF NOT EXISTS asset_observations(
    chain TEXT NOT NULL,
    position INTEGER NOT NULL,
    asset TEXT NOT NULL,
    metadata_json TEXT NOT NULL,
    PRIMARY KEY(chain, asset, position)
);
CREATE INDEX IF NOT EXISTS asset_observations_position ON asset_observations(chain, position);
CREATE INDEX IF NOT EXISTS asset_observations_asset ON asset_observations(asset, position);
CREATE TABLE IF NOT EXISTS account_observations(
    chain TEXT NOT NULL,
    position INTEGER NOT NULL,
    account TEXT NOT NULL,
    PRIMARY KEY(chain, account, position)
);
CREATE INDEX IF NOT EXISTS account_observations_position ON account_observations(chain, position);
CREATE TABLE IF NOT EXISTS transfers(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    height_or_seq INTEGER NOT NULL,
    chain TEXT NOT NULL,
    kind TEXT NOT NULL,
    direction TEXT NOT NULL,
    account TEXT NOT NULL,
    counterparty TEXT,
    asset TEXT NOT NULL,
    amount TEXT NOT NULL,
    tx_id TEXT NOT NULL,
    ordinal INTEGER NOT NULL,
    decoded_json TEXT NOT NULL,
    tx_index INTEGER NOT NULL DEFAULT 0,
    UNIQUE(chain, tx_id, ordinal, direction)
);
CREATE INDEX IF NOT EXISTS transfers_account ON transfers(account, id);
CREATE INDEX IF NOT EXISTS transfers_chain_position ON transfers(chain, height_or_seq);
CREATE TABLE IF NOT EXISTS events(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    height_or_seq INTEGER NOT NULL,
    chain TEXT NOT NULL,
    source TEXT NOT NULL,
    name TEXT NOT NULL,
    contract TEXT,
    account TEXT,
    tx_id TEXT NOT NULL,
    ordinal INTEGER NOT NULL,
    decoded_json TEXT NOT NULL,
    UNIQUE(chain, source, tx_id, ordinal)
);
CREATE INDEX IF NOT EXISTS events_account ON events(account, id);
CREATE INDEX IF NOT EXISTS events_chain_position ON events(chain, height_or_seq);
CREATE TABLE IF NOT EXISTS name_blocks(
    position INTEGER PRIMARY KEY,
    timestamp INTEGER NOT NULL
);
CREATE VIEW IF NOT EXISTS name_clock AS
    SELECT MAX(unixepoch(), COALESCE((SELECT timestamp FROM name_blocks ORDER BY position DESC LIMIT 1), 0)) AS current_time_s;
CREATE TABLE IF NOT EXISTS name_events(
    chain TEXT NOT NULL,
    position INTEGER NOT NULL,
    height INTEGER NOT NULL,
    tx_hash TEXT NOT NULL,
    log_index INTEGER NOT NULL,
    node TEXT NOT NULL,
    action TEXT NOT NULL,
    from_address TEXT NOT NULL,
    timestamp INTEGER NOT NULL,
    data JSON NOT NULL,
    PRIMARY KEY(tx_hash, log_index)
);
CREATE INDEX IF NOT EXISTS name_events_position ON name_events(chain, position);
CREATE INDEX IF NOT EXISTS name_events_node ON name_events(node, height, log_index);
CREATE TABLE IF NOT EXISTS names(
    node TEXT PRIMARY KEY,
    label TEXT,
    name TEXT,
    owner TEXT,
    registrant TEXT,
    resolver TEXT,
    resolved_address TEXT,
    contenthash TEXT,
    registered_at INTEGER,
    expires_at TEXT,
    token_id TEXT
);
CREATE INDEX IF NOT EXISTS names_owner_expiry ON names(lower(owner), CAST(expires_at AS INTEGER))
    WHERE label IS NOT NULL AND name IS NOT NULL AND owner IS NOT NULL;
CREATE INDEX IF NOT EXISTS names_target_expiry ON names(lower(resolved_address), CAST(expires_at AS INTEGER))
    WHERE label IS NOT NULL AND name IS NOT NULL AND owner IS NOT NULL;
CREATE INDEX IF NOT EXISTS names_registration ON names(registered_at, node)
    WHERE label IS NOT NULL AND name IS NOT NULL AND owner IS NOT NULL;
CREATE INDEX IF NOT EXISTS names_name ON names(lower(name))
    WHERE label IS NOT NULL AND name IS NOT NULL AND owner IS NOT NULL;
CREATE TABLE IF NOT EXISTS explorer_transfers(
    account TEXT NOT NULL,
    key INTEGER NOT NULL,
    height_or_seq INTEGER NOT NULL,
    kind TEXT NOT NULL,
    direction TEXT NOT NULL,
    counterparty TEXT,
    asset TEXT NOT NULL,
    amount TEXT NOT NULL,
    tx_id TEXT NOT NULL,
    ordinal INTEGER NOT NULL,
    decoded_json TEXT NOT NULL,
    tx_index INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(account, key)
);
CREATE TABLE IF NOT EXISTS holder_records(
    chain TEXT NOT NULL,
    height INTEGER NOT NULL,
    tx_index INTEGER NOT NULL,
    log_index INTEGER NOT NULL,
    holder TEXT NOT NULL,
    kind TEXT NOT NULL,
    contract TEXT NOT NULL,
    record_id TEXT NOT NULL,
    event TEXT NOT NULL,
    state TEXT NOT NULL,
    tx_id TEXT NOT NULL,
    decoded_json TEXT NOT NULL,
    PRIMARY KEY(chain, height, tx_index, log_index)
);
CREATE INDEX IF NOT EXISTS holder_records_holder ON holder_records(holder, kind, height, tx_index, log_index);
CREATE INDEX IF NOT EXISTS holder_records_record ON holder_records(holder, contract, record_id);
CREATE TABLE IF NOT EXISTS explorer_accounts(
    account TEXT PRIMARY KEY,
    imported_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS explorer_progress(
    account TEXT NOT NULL,
    feed TEXT NOT NULL,
    next_query TEXT,
    PRIMARY KEY(account, feed)
);
CREATE TABLE IF NOT EXISTS cursors(
    chain TEXT PRIMARY KEY,
    position INTEGER NOT NULL,
    hash TEXT NOT NULL,
    finalized_position INTEGER,
    finalized_boundary INTEGER,
    updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS source_observations(
    chain TEXT PRIMARY KEY,
    source_head INTEGER,
    source_head_at INTEGER,
    tx_index_disabled INTEGER NOT NULL DEFAULT 0,
    indexed_position INTEGER,
    last_success_at INTEGER,
    last_error TEXT,
    last_error_at INTEGER,
    consecutive_failures INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS source_sessions(
    chain TEXT PRIMARY KEY,
    reconciled INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS backfill_cursors(
    chain TEXT PRIMARY KEY,
    position INTEGER NOT NULL,
    hash TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settlement_evidence(
    chain TEXT NOT NULL,
    activity_id TEXT NOT NULL,
    sequence INTEGER NOT NULL,
    document TEXT NOT NULL,
    last_attempt INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(chain, activity_id, sequence)
);
CREATE TABLE IF NOT EXISTS chain_links(
    chain TEXT NOT NULL,
    position INTEGER NOT NULL,
    hash TEXT NOT NULL,
    parent TEXT NOT NULL,
    link TEXT NOT NULL,
    boundary INTEGER NOT NULL,
    PRIMARY KEY(chain, position)
);
";

/// Evidence source of the published node stability level: block commit.
/// It never implies `LayerX` settlement.
pub const STABILITY_SOURCE: &str = "block_commit";
/// Explorer row keys are strictly below this value.
pub const EXPLORER_KEY_LIMIT: u64 = (1 << 62) - 1;
/// The provenance of explorer-imported rows.
pub const EXPLORER_SOURCE: &str = "explorer_api";
/// Settlement level published when no receipt-bound checkpoint or anchor
/// evidence has been verified for a row.
pub const SETTLEMENT_UNVERIFIED: &str = "unverified";
/// Why settlement is unverified: the index holds no verified checkpoint or
/// anchor evidence bound to the receipt.
pub const SETTLEMENT_UNAVAILABLE_REASON: &str = "no_verified_checkpoint_evidence";

/// A history position: the block height (or `LayerX` sequence), the index of
/// the source transaction in it and the log index of the row inside that
/// block. Native value rows sit at log index 0 together with their
/// transaction's first log, ordered before it.
#[derive(Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub struct Position {
    pub height: u64,
    pub tx_index: u32,
    pub log_index: u32,
}

impl Position {
    /// The length of a cursor's text form.
    pub const TEXT_LENGTH: usize = 32;

    /// The cursor text: 32 lowercase hex digits, the big-endian `u64`
    /// height, then the big-endian `u32` transaction and log indexes.
    #[must_use]
    pub fn encode(&self) -> String {
        format!(
            "{:016x}{:08x}{:08x}",
            self.height, self.tx_index, self.log_index
        )
    }

    /// Parses a cursor text exactly as [`Position::encode`] writes it.
    /// Anything else, including upper-case digits, another length or a
    /// height the store cannot hold, is refused.
    #[must_use]
    pub fn parse(text: &str) -> Option<Self> {
        if text.len() != Self::TEXT_LENGTH
            || !text
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
        {
            return None;
        }
        let height = u64::from_str_radix(&text[..16], 16).ok()?;
        i64::try_from(height).ok()?;
        Some(Self {
            height,
            tx_index: u32::from_str_radix(&text[16..24], 16).ok()?,
            log_index: u32::from_str_radix(&text[24..], 16).ok()?,
        })
    }

    fn from_stored(height: i64, tx_index: i64, log_index: i64) -> Result<Self, IndexError> {
        let index = |value: i64| {
            u32::try_from(value)
                .map_err(|_| IndexError::Store(format!("stored index {value} is not a u32")))
        };
        Ok(Self {
            height: unsigned(height)?,
            tx_index: index(tx_index)?,
            log_index: index(log_index)?,
        })
    }
}

/// One decoded transfer leg.
#[derive(Clone, Debug, PartialEq)]
pub struct TransferRow {
    pub height_or_seq: u64,
    /// The index of the source transaction in its block.
    pub tx_index: u32,
    pub kind: String,
    /// `in` for a credit to `account`, `out` for a debit from it.
    pub direction: &'static str,
    pub account: String,
    pub counterparty: Option<String>,
    pub asset: String,
    pub amount: String,
    pub tx_id: String,
    pub ordinal: u64,
    pub decoded: Value,
}

/// One decoded event.
#[derive(Clone, Debug, PartialEq)]
pub struct EventRow {
    pub height_or_seq: u64,
    pub source: String,
    pub name: String,
    pub contract: Option<String>,
    pub account: Option<String>,
    pub tx_id: String,
    pub ordinal: u64,
    pub decoded: Value,
}

#[derive(Clone, Debug, PartialEq)]
pub struct NameEventRow {
    pub height: u64,
    pub tx_hash: String,
    pub log_index: u64,
    pub node: String,
    pub action: String,
    pub from_address: String,
    pub timestamp: u64,
    pub data: Value,
}

#[derive(Clone, Copy, Debug, Default)]
pub enum NameOrder {
    Asc,
    #[default]
    Desc,
}

/// Maximum complete name history or portfolio returned by a public read.
pub const MAXIMUM_NAME_RESULTS: usize = 500;

impl NameOrder {
    fn sql(self) -> &'static str {
        match self {
            Self::Asc => "ASC",
            Self::Desc => "DESC",
        }
    }
}

#[derive(Clone, Debug)]
pub struct NameRecord {
    pub node: String,
    pub name: String,
    pub owner: String,
    pub registrant: Option<String>,
    pub resolver: Option<String>,
    pub resolved_address: Option<String>,
    pub registration_date: Option<String>,
    pub expiry_date: Option<String>,
    pub token_id: Option<String>,
    pub registrar: Option<String>,
    pub active: bool,
}

/// One budget or grant record event, keyed by the transaction sender as
/// its holder.
#[derive(Clone, Debug, PartialEq)]
pub struct HolderRow {
    pub position: Position,
    pub holder: String,
    /// `budget` or `grant`.
    pub kind: &'static str,
    pub contract: &'static str,
    pub record_id: String,
    pub event: &'static str,
    /// The record state this event leaves: `active`, `revoked` or `closed`.
    pub state: &'static str,
    pub tx_id: String,
    pub decoded: Value,
}

/// One asset observed in a unit.
#[derive(Clone, Debug, PartialEq)]
pub struct AssetRow {
    pub asset: String,
    pub chain: String,
    pub kind: String,
    pub address: Option<String>,
    pub denom: Option<String>,
    pub metadata: Value,
}

/// One chain unit: a `LayerX` batch or a Paxeer block.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Unit {
    pub chain: String,
    pub position: u64,
    /// The unit's own identity (batch id or block hash).
    pub hash: String,
    /// What the unit declares its predecessor's link to be.
    pub parent: String,
    /// What the successor must declare as its parent.
    pub link: String,
    /// The largest `height_or_seq` any row in this unit may carry.
    pub boundary: u64,
    pub transfers: Vec<TransferRow>,
    pub events: Vec<EventRow>,
    /// Present for every block decoded with the names registry, even without logs.
    pub names_timestamp: Option<u64>,
    pub name_events: Vec<NameEventRow>,
    pub holders: Vec<HolderRow>,
    pub assets: Vec<AssetRow>,
    pub accounts: Vec<String>,
}

/// The stored link of one indexed unit.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StoredLink {
    pub position: u64,
    pub hash: String,
    pub parent: String,
    pub link: String,
    pub boundary: u64,
}

/// A chain's durable cursor.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Cursor {
    pub position: u64,
    pub hash: String,
    pub finalized_position: Option<u64>,
    pub finalized_boundary: Option<u64>,
}

/// A chain's history backfill cursor, kept apart from its live cursor.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BackfillCursor {
    pub position: u64,
    pub hash: String,
}

/// A source's durable observation state: the last successful head
/// observation and the most recent failure, kept across restarts.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SourceObservation {
    pub reconciled: bool,
    pub tx_index_disabled: bool,
    pub source_head: Option<u64>,
    pub indexed_position: Option<u64>,
    pub last_success_at: Option<u64>,
    pub last_error: Option<String>,
    pub last_error_at: Option<u64>,
    pub consecutive_failures: u64,
}

/// One page of API items.
#[derive(Clone, Debug, PartialEq)]
pub struct Page {
    pub items: Vec<Value>,
    pub next_cursor: Option<String>,
}

fn chain_record(row: &Row<'_>) -> rusqlite::Result<ChainRecord> {
    Ok(ChainRecord {
        id: row.get(0)?,
        name: row.get(1)?,
        operator: row.get(2)?,
        status: row.get(3)?,
        chain_id: row.get(4)?,
        created_height: row.get(5)?,
        bond: row.get(6)?,
        gas_allowance: row.get(7)?,
        byte_allowance: row.get(8)?,
        fee_share_bps: row.get(9)?,
    })
}

fn add_bond(left: &str, right: &str) -> Result<String, IndexError> {
    let valid = |text: &str| {
        !text.is_empty()
            && text.bytes().all(|byte| byte.is_ascii_digit())
            && (text == "0" || !text.starts_with('0'))
    };
    if !valid(left) || !valid(right) {
        return Err(IndexError::Integrity("invalid chain bond".to_owned()));
    }
    let mut a = left.bytes().rev();
    let mut b = right.bytes().rev();
    let mut carry = 0;
    let mut digits = Vec::new();
    loop {
        let (a, b) = (a.next(), b.next());
        if a.is_none() && b.is_none() && carry == 0 {
            break;
        }
        let sum = a.map_or(0, |v| v - b'0') + b.map_or(0, |v| v - b'0') + carry;
        digits.push(char::from(b'0' + sum % 10));
        carry = sum / 10;
    }
    let sum: String = digits.into_iter().rev().collect();
    let max = "115792089237316195423570985008687907853269984665640564039457584007913129639935";
    if sum.len() > max.len() || (sum.len() == max.len() && sum.as_str() > max) {
        return Err(IndexError::Integrity(
            "chain bond exceeds uint256".to_owned(),
        ));
    }
    Ok(sum)
}

/// The shared `SQLite` store.
pub struct Store {
    connection: Mutex<Connection>,
}

fn signed(value: u64) -> Result<i64, IndexError> {
    i64::try_from(value).map_err(|_| IndexError::Store(format!("{value} exceeds SQLite range")))
}

fn unsigned(value: i64) -> Result<u64, IndexError> {
    u64::try_from(value).map_err(|_| IndexError::Store(format!("stored {value} is negative")))
}

/// A transfer ordinal as the log index of its history position.
fn log_index(ordinal: u64) -> Result<u32, IndexError> {
    u32::try_from(ordinal).map_err(|_| {
        IndexError::Integrity(format!(
            "transfer ordinal {ordinal} exceeds the u32 log index of a history position"
        ))
    })
}

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| {
            i64::try_from(elapsed.as_secs()).unwrap_or(i64::MAX)
        })
}

fn parse_json(text: &str) -> Value {
    serde_json::from_str(text).unwrap_or(Value::Null)
}

/// The log index of a row's history position: a log's ordinal is its log
/// index plus one and a native value row's ordinal is 0, so the native row
/// shares log index 0 with its transaction's first log and sorts before it.
const POSITION_LOG_INDEX: &str = "(MAX(ordinal, 1) - 1)";

/// The history row layout shared by the indexed and explorer-imported
/// branches; `{filter}` is the position predicate over `?4`..`?6`.
const HISTORY_ROWS: &str = "
SELECT id, height_or_seq, chain, kind, direction, account, counterparty, asset, amount, tx_id,
    ordinal, decoded_json,
    NULL,
    tx_index, 0 AS source
FROM transfers WHERE account = ?1 AND (?2 IS NULL OR kind = ?2) AND {filter}
UNION ALL
SELECT key, height_or_seq, NULL, kind, direction, account, counterparty, asset, amount, tx_id,
    ordinal, decoded_json, NULL, tx_index, 1 AS source
FROM explorer_transfers WHERE ?3 AND account = ?1 AND (?2 IS NULL OR kind = ?2) AND {filter}
ORDER BY 2, 14, 11, 15, 1 LIMIT ?7";

/// One account's history rows, indexed and (when `explorer`) imported.
struct HistoryQuery<'a> {
    connection: &'a Connection,
    finality: &'a [(String, Option<i64>)],
    account: &'a str,
    kind: Option<&'a str>,
    explorer: bool,
}

impl HistoryQuery<'_> {
    /// Up to `fetch` rows strictly after `cursor`, in position order.
    fn after(
        &self,
        cursor: Option<Position>,
        fetch: usize,
    ) -> Result<Vec<(Position, Value)>, IndexError> {
        self.read(
            &format!(
                "(?4 IS NULL OR (height_or_seq, tx_index, {POSITION_LOG_INDEX}) > (?4, ?5, ?6))"
            ),
            cursor,
            i64::try_from(fetch).unwrap_or(i64::MAX),
        )
    }

    /// Every row at `position`.
    fn at(&self, position: Position) -> Result<Vec<(Position, Value)>, IndexError> {
        self.read(
            &format!("(height_or_seq, tx_index, {POSITION_LOG_INDEX}) = (?4, ?5, ?6)"),
            Some(position),
            -1,
        )
    }

    fn read(
        &self,
        filter: &str,
        position: Option<Position>,
        fetch: i64,
    ) -> Result<Vec<(Position, Value)>, IndexError> {
        let (height, tx_index, log_index) = match position {
            Some(position) => (
                Some(signed(position.height)?),
                Some(position.tx_index),
                Some(position.log_index),
            ),
            None => (None, None, None),
        };
        let mut statement = self
            .connection
            .prepare(&HISTORY_ROWS.replace("{filter}", filter))?;
        let rows = statement
            .query_map(
                params![
                    self.account,
                    self.kind,
                    self.explorer,
                    height,
                    tx_index,
                    log_index,
                    fetch
                ],
                |row| {
                    let document = if row.get::<_, i64>(14)? == 0 {
                        Store::transfer_document(row, self.finality)?
                    } else {
                        Store::explorer_document(row)?
                    };
                    Ok((
                        row.get::<_, i64>(1)?,
                        row.get::<_, i64>(13)?,
                        row.get::<_, i64>(10)?,
                        document,
                    ))
                },
            )?
            .collect::<Result<Vec<_>, _>>()?;
        rows.into_iter()
            .map(|(height, tx_index, ordinal, document)| {
                Ok((
                    Position::from_stored(height, tx_index, ordinal.max(1) - 1)?,
                    document,
                ))
            })
            .collect()
    }
}

/// One stored holder record event.
struct RecordEvent {
    height: i64,
    tx_index: i64,
    log_index: i64,
    event: String,
    state: String,
    tx_id: String,
    decoded: String,
}

impl RecordEvent {
    fn read(row: &Row<'_>, offset: usize) -> rusqlite::Result<Self> {
        Ok(Self {
            height: row.get(offset)?,
            tx_index: row.get(offset + 1)?,
            log_index: row.get(offset + 2)?,
            event: row.get(offset + 3)?,
            state: row.get(offset + 4)?,
            tx_id: row.get(offset + 5)?,
            decoded: row.get(offset + 6)?,
        })
    }

    fn position(&self) -> Result<Position, IndexError> {
        Position::from_stored(self.height, self.tx_index, self.log_index)
    }

    fn document(&self) -> Result<Value, IndexError> {
        let position = self.position()?;
        Ok(json!({
            "event": self.event,
            "state": self.state,
            "height": position.height.to_string(),
            "tx_index": position.tx_index.to_string(),
            "log_index": position.log_index.to_string(),
            "cursor": position.encode(),
            "tx_id": self.tx_id,
            "decoded": parse_json(&self.decoded),
        }))
    }
}

impl Store {
    /// Opens (creating when absent) the store at `path`.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] when `SQLite` cannot open or migrate it.
    pub fn open(path: &Path) -> Result<Self, IndexError> {
        let connection = Connection::open(path)?;
        connection.busy_timeout(Duration::from_secs(5))?;
        connection.pragma_update(None, "journal_mode", "WAL")?;
        Self::initialise(connection)
    }

    /// Opens a private in-memory store.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] when `SQLite` fails.
    pub fn open_in_memory() -> Result<Self, IndexError> {
        Self::initialise(Connection::open_in_memory()?)
    }

    fn initialise(mut connection: Connection) -> Result<Self, IndexError> {
        connection.pragma_update(None, "synchronous", "FULL")?;
        connection.pragma_update(None, "foreign_keys", "ON")?;
        connection.execute_batch(SCHEMA)?;
        Self::migrate_projections(&mut connection)?;
        let observed_at_column: i64 = connection.query_row(
            "SELECT COUNT(*) FROM pragma_table_info('source_observations') WHERE name = 'source_head_at'",
            [], |row| row.get(0),
        )?;
        if observed_at_column == 0 {
            connection.execute_batch(
                "ALTER TABLE source_observations ADD COLUMN source_head_at INTEGER",
            )?;
        }
        let index_disabled_column: i64 = connection.query_row(
            "SELECT COUNT(*) FROM pragma_table_info('source_observations') WHERE name = 'tx_index_disabled'",
            [], |row| row.get(0),
        )?;
        if index_disabled_column == 0 {
            connection.execute_batch(
                "ALTER TABLE source_observations ADD COLUMN tx_index_disabled INTEGER NOT NULL DEFAULT 0",
            )?;
        }
        let depth_column: i64 = connection.query_row(
            "SELECT COUNT(*) FROM pragma_table_info('cursors') WHERE name = 'stability_depth'",
            [],
            |row| row.get(0),
        )?;
        if depth_column == 0 {
            connection.execute_batch("ALTER TABLE cursors ADD COLUMN stability_depth TEXT")?;
        }
        Self::migrate_positions(&mut connection)?;
        Self::retire_settlement_documents(&mut connection)?;
        Ok(Self {
            connection: Mutex::new(connection),
        })
    }

    /// Retain pre-upgrade documents for historical inspection, outside every output query.
    fn retire_settlement_documents(connection: &mut Connection) -> Result<(), IndexError> {
        let tx = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute_batch("CREATE TABLE IF NOT EXISTS retired_settlement_evidence(
            chain TEXT NOT NULL, activity_id TEXT NOT NULL, sequence INTEGER NOT NULL,
            document TEXT NOT NULL, last_attempt INTEGER NOT NULL,
            PRIMARY KEY(chain, activity_id, sequence, document));
            CREATE TABLE IF NOT EXISTS store_migrations(name TEXT PRIMARY KEY);
            INSERT OR IGNORE INTO retired_settlement_evidence
                SELECT chain, activity_id, sequence, document, last_attempt FROM settlement_evidence;
            DELETE FROM settlement_evidence;
            INSERT OR IGNORE INTO store_migrations(name) VALUES ('retire-settlement-output-v1');")?;
        tx.commit()?;
        Ok(())
    }

    /// Upgrades a store written before projections were versioned: adds the
    /// provenance columns and records every existing asset and account as
    /// observed at the chain's first position, so nothing already indexed is
    /// lost and a later rollback only removes what it actually orphans.
    fn migrate_projections(connection: &mut Connection) -> Result<(), IndexError> {
        let current: i64 = connection.query_row(
            "SELECT COUNT(*) FROM pragma_table_info('assets') WHERE name = 'configured'",
            [],
            |row| row.get(0),
        )?;
        if current > 0 {
            return Ok(());
        }
        let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        transaction.execute_batch(
            "ALTER TABLE assets ADD COLUMN configured INTEGER NOT NULL DEFAULT 0;
             ALTER TABLE assets ADD COLUMN configured_metadata_json TEXT;
             ALTER TABLE assets ADD COLUMN observed_chain TEXT;
             ALTER TABLE assets ADD COLUMN observed_position INTEGER;
             INSERT OR IGNORE INTO asset_observations(chain, position, asset, metadata_json)
                 SELECT chain, 0, asset, metadata_json FROM assets;
             UPDATE assets SET observed_chain = chain, observed_position = 0
                 WHERE metadata_json != '{}';
             INSERT OR IGNORE INTO account_observations(chain, position, account)
                 SELECT chain, first_seen, account FROM accounts;
             INSERT OR IGNORE INTO account_observations(chain, position, account)
                 SELECT chain, last_seen, account FROM accounts;",
        )?;
        transaction.commit()?;
        Ok(())
    }

    /// Adds the transaction index to a store written before history paged
    /// by position. Node-indexed rows keep their place at index 0; the
    /// explorer import is a cache, so it is dropped and read again with
    /// its transaction indexes on the account's next history read.
    fn migrate_positions(connection: &mut Connection) -> Result<(), IndexError> {
        let has_column = |table: &str| -> Result<bool, IndexError> {
            let count: i64 = connection.query_row(
                "SELECT COUNT(*) FROM pragma_table_info(?1) WHERE name = 'tx_index'",
                params![table],
                |row| row.get(0),
            )?;
            Ok(count > 0)
        };
        let transfers = has_column("transfers")?;
        let explorer = has_column("explorer_transfers")?;
        let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if !transfers {
            transaction.execute_batch(
                "ALTER TABLE transfers ADD COLUMN tx_index INTEGER NOT NULL DEFAULT 0",
            )?;
        }
        if !explorer {
            transaction.execute_batch(
                "ALTER TABLE explorer_transfers ADD COLUMN tx_index INTEGER NOT NULL DEFAULT 0;
                 DELETE FROM explorer_transfers;
                 DELETE FROM explorer_accounts;",
            )?;
        }
        transaction.execute_batch(
            "CREATE INDEX IF NOT EXISTS transfers_account_position
                 ON transfers(account, height_or_seq, tx_index, ordinal);
             CREATE INDEX IF NOT EXISTS explorer_transfers_position
                 ON explorer_transfers(account, height_or_seq, tx_index, ordinal);",
        )?;
        transaction.commit()?;
        Ok(())
    }

    fn lock(&self) -> Result<MutexGuard<'_, Connection>, IndexError> {
        self.connection
            .lock()
            .map_err(|_| IndexError::Store("store lock is poisoned".to_owned()))
    }

    /// The durable cursor of `chain`, when it has indexed anything.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] on `SQLite` failure.
    pub fn cursor(&self, chain: &str) -> Result<Option<Cursor>, IndexError> {
        let connection = self.lock()?;
        let row = connection
            .query_row(
                "SELECT position, hash, finalized_position, finalized_boundary FROM cursors WHERE chain = ?1",
                params![chain],
                |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, Option<i64>>(2)?,
                        row.get::<_, Option<i64>>(3)?,
                    ))
                },
            )
            .optional()?;
        row.map(|(position, hash, finalized, boundary)| {
            Ok(Cursor {
                position: unsigned(position)?,
                hash,
                finalized_position: finalized.map(unsigned).transpose()?,
                finalized_boundary: boundary.map(unsigned).transpose()?,
            })
        })
        .transpose()
    }

    /// The stored link of `chain` at `position`.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] on `SQLite` failure.
    pub fn link(&self, chain: &str, position: u64) -> Result<Option<StoredLink>, IndexError> {
        let connection = self.lock()?;
        Self::link_in(&connection, chain, position)
    }

    fn link_in(
        connection: &Connection,
        chain: &str,
        position: u64,
    ) -> Result<Option<StoredLink>, IndexError> {
        let row = connection
            .query_row(
                "SELECT hash, parent, link, boundary FROM chain_links WHERE chain = ?1 AND position = ?2",
                params![chain, signed(position)?],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, i64>(3)?,
                    ))
                },
            )
            .optional()?;
        row.map(|(hash, parent, link, boundary)| {
            Ok(StoredLink {
                position,
                hash,
                parent,
                link,
                boundary: unsigned(boundary)?,
            })
        })
        .transpose()
    }

    /// Commits one unit atomically and advances the cursor to it.
    /// `finality_depth` decides which older unit becomes final and how many
    /// links are retained for reorg detection.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] on `SQLite` failure; nothing is written.
    pub fn commit(&self, unit: &Unit, finality_depth: u64) -> Result<(), IndexError> {
        let mut connection = self.lock()?;
        let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let stamp = now();
        let (finalized, finalized_boundary) =
            Self::write_unit(&transaction, unit, finality_depth, stamp)?;
        Self::write_cursor(
            &transaction,
            &unit.chain,
            unit.position,
            &unit.hash,
            finalized,
            finalized_boundary,
            stamp,
        )?;
        transaction.execute(
            "UPDATE cursors SET stability_depth = ?2 WHERE chain = ?1",
            params![unit.chain, finality_depth.to_string()],
        )?;
        transaction.commit()?;
        Ok(())
    }

    /// The backfill cursor of `chain`, when a backfill has committed
    /// anything.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] on `SQLite` failure.
    pub fn backfill_cursor(&self, chain: &str) -> Result<Option<BackfillCursor>, IndexError> {
        let connection = self.lock()?;
        let row = connection
            .query_row(
                "SELECT position, hash FROM backfill_cursors WHERE chain = ?1",
                params![chain],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()?;
        row.map(|(position, hash)| {
            Ok(BackfillCursor {
                position: unsigned(position)?,
                hash,
            })
        })
        .transpose()
    }

    /// Commits one backfilled unit atomically with exactly the rows
    /// [`Store::commit`] writes, advancing the backfill cursor instead of
    /// the live one. Refuses a unit at or below the live cursor, which the
    /// live ingester already owns.
    ///
    /// # Errors
    /// Returns [`IndexError::Integrity`] on overlap with live history and
    /// [`IndexError::Store`] on `SQLite` failure; nothing is written.
    pub fn commit_backfill(&self, unit: &Unit, finality_depth: u64) -> Result<(), IndexError> {
        let mut connection = self.lock()?;
        let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if let Some(live) = Self::live_position(&transaction, &unit.chain)? {
            if live >= unit.position {
                return Err(IndexError::Integrity(format!(
                    "{} backfill at {} overlaps the live cursor at {live}",
                    unit.chain, unit.position
                )));
            }
        }
        let stamp = now();
        Self::write_unit(&transaction, unit, finality_depth, stamp)?;
        transaction.execute(
            "INSERT INTO backfill_cursors(chain, position, hash, updated_at) VALUES(?1, ?2, ?3, ?4)
             ON CONFLICT(chain) DO UPDATE SET position = excluded.position, hash = excluded.hash,
               updated_at = excluded.updated_at",
            params![unit.chain, signed(unit.position)?, unit.hash, stamp],
        )?;
        transaction.commit()?;
        Ok(())
    }

    /// Hands a completed backfill over to live ingestion: writes the live
    /// cursor of `chain` at exactly `cutover`, with the finality the live
    /// path would have recorded there, so live ingestion resumes at
    /// `cutover + 1`. Idempotent once the live cursor sits at `cutover`.
    ///
    /// # Errors
    /// Returns [`IndexError::Integrity`] when the live cursor is past the
    /// cutover or the backfill has not reached it, and
    /// [`IndexError::Store`] on `SQLite` failure.
    pub fn finish_backfill(
        &self,
        chain: &str,
        cutover: u64,
        finality_depth: u64,
    ) -> Result<(), IndexError> {
        let mut connection = self.lock()?;
        let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        match Self::live_position(&transaction, chain)? {
            Some(live) if live > cutover => {
                return Err(IndexError::Integrity(format!(
                    "{chain} live cursor at {live} is already past the cutover {cutover}"
                )))
            }
            Some(live) if live == cutover => return Ok(()),
            _ => {}
        }
        let backfilled: Option<(i64, String)> = transaction
            .query_row(
                "SELECT position, hash FROM backfill_cursors WHERE chain = ?1",
                params![chain],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()?;
        let Some((position, hash)) = backfilled else {
            return Err(IndexError::Integrity(format!(
                "{chain} backfill has not committed anything; cannot cut over at {cutover}"
            )));
        };
        if unsigned(position)? != cutover {
            return Err(IndexError::Integrity(format!(
                "{chain} backfill stopped at {position}, not at the cutover {cutover}"
            )));
        }
        let link = Self::link_in(&transaction, chain, cutover)?.ok_or_else(|| {
            IndexError::Integrity(format!(
                "{chain} has no stored link at the cutover {cutover}"
            ))
        })?;
        if link.hash != hash {
            return Err(IndexError::Integrity(format!(
                "{chain} backfill cursor and link disagree at the cutover {cutover}"
            )));
        }
        let finalized = cutover.checked_sub(finality_depth);
        let finalized_boundary = match finalized {
            Some(finalized) => Self::link_in(&transaction, chain, finalized)?
                .map(|link| signed(link.boundary))
                .transpose()?,
            None => None,
        };
        Self::write_cursor(
            &transaction,
            chain,
            cutover,
            &hash,
            finalized,
            finalized_boundary,
            now(),
        )?;
        transaction.execute(
            "UPDATE cursors SET stability_depth = ?2 WHERE chain = ?1",
            params![chain, finality_depth.to_string()],
        )?;
        transaction.commit()?;
        Ok(())
    }

    fn live_position(connection: &Connection, chain: &str) -> Result<Option<u64>, IndexError> {
        let position: Option<i64> = connection
            .query_row(
                "SELECT position FROM cursors WHERE chain = ?1",
                params![chain],
                |row| row.get(0),
            )
            .optional()?;
        position.map(unsigned).transpose()
    }

    fn write_cursor(
        connection: &Connection,
        chain: &str,
        position: u64,
        hash: &str,
        finalized: Option<u64>,
        finalized_boundary: Option<i64>,
        stamp: i64,
    ) -> Result<(), IndexError> {
        connection.execute(
            "INSERT INTO cursors(chain, position, hash, finalized_position, finalized_boundary, updated_at)
             VALUES(?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(chain) DO UPDATE SET position = excluded.position, hash = excluded.hash,
               finalized_position = COALESCE(excluded.finalized_position, cursors.finalized_position),
               finalized_boundary = excluded.finalized_boundary,
               updated_at = excluded.updated_at",
            params![
                chain,
                signed(position)?,
                hash,
                finalized.map(signed).transpose()?,
                finalized_boundary,
                stamp
            ],
        )?;
        Ok(())
    }

    /// Writes a unit's rows and chain link, prunes links below the new
    /// finalized position, and answers that position with its boundary.
    #[allow(
        clippy::too_many_lines,
        reason = "Keep every row family and cursor update in one atomic unit write path."
    )]
    fn write_unit(
        transaction: &Connection,
        unit: &Unit,
        finality_depth: u64,
        stamp: i64,
    ) -> Result<(Option<u64>, Option<i64>), IndexError> {
        let position = signed(unit.position)?;
        for (event, ordinal) in unit
            .events
            .iter()
            .filter(|event| event.source == "chain-registry-change")
            .zip(0_i64..)
        {
            let change: ChainRow = serde_json::from_value(event.decoded.clone())
                .map_err(|error| IndexError::Store(format!("chain registry change: {error}")))?;
            transaction.execute("INSERT INTO chain_registry_events(source_chain, position, ordinal, data) VALUES(?1, ?2, ?3, ?4)",
                params![unit.chain, position, ordinal, event.decoded.to_string()])?;
            Self::apply_chain_event(transaction, &change)?;
        }
        let mut chain_transactions = Vec::new();
        for event in unit
            .events
            .iter()
            .filter(|event| event.source == "chain-transaction")
        {
            let chain = event.decoded["chain"].as_str().ok_or_else(|| {
                IndexError::Integrity("chain transaction has no chain".to_owned())
            })?;
            let chain_id = event.decoded["chain_id"].as_u64().ok_or_else(|| {
                IndexError::Integrity("chain transaction has no chain id".to_owned())
            })?;
            let known: bool = transaction.query_row(
                "SELECT EXISTS(SELECT 1 FROM chains WHERE 'pax:' || id = ?1 AND chain_id = ?2)",
                params![chain, signed(chain_id)?],
                |row| row.get(0),
            )?;
            if !known {
                continue;
            }
            let gas_used = event.decoded["gas_used"].as_u64().ok_or_else(|| {
                IndexError::Integrity("chain transaction has no gas usage".to_owned())
            })?;
            transaction.execute("INSERT INTO chain_transactions(source_chain, position, tx_id, chain, gas_used) VALUES(?1, ?2, ?3, ?4, ?5)",
                params![unit.chain, position, event.tx_id, chain, signed(gas_used)?])?;
            transaction.execute(
                "INSERT INTO chain_activity(chain, tx_count, gas_used, last_height)
                 VALUES(?1, 1, ?2, ?3)
                 ON CONFLICT(chain) DO UPDATE SET tx_count = chain_activity.tx_count + 1,
                    gas_used = chain_activity.gas_used + excluded.gas_used,
                    last_height = MAX(chain_activity.last_height, excluded.last_height)",
                params![chain, signed(gas_used)?, position],
            )?;
            chain_transactions.push(ChainTransaction {
                tx_id: event.tx_id.clone(),
                chain: chain.to_owned(),
                gas_used,
            });
        }
        let row_chain = |tx_id: &str| {
            chain_transactions
                .iter()
                .find(|tx| tx.tx_id == tx_id)
                .map_or(unit.chain.as_str(), |tx| tx.chain.as_str())
        };
        let mut observed: Vec<&str> = Vec::with_capacity(unit.assets.len());
        for asset in &unit.assets {
            transaction.execute(
                "INSERT INTO assets(asset, chain, kind, address, denom, first_seen, metadata_json)
                 VALUES(?1, ?2, ?3, ?4, ?5, ?6, '{}')
                 ON CONFLICT(asset) DO UPDATE SET
                   denom = COALESCE(assets.denom, excluded.denom),
                   address = COALESCE(assets.address, excluded.address)",
                params![
                    asset.asset,
                    asset.chain,
                    asset.kind,
                    asset.address,
                    asset.denom,
                    stamp
                ],
            )?;
            transaction.execute(
                "INSERT INTO asset_observations(chain, position, asset, metadata_json)
                 VALUES(?1, ?2, ?3, ?4)
                 ON CONFLICT(chain, asset, position) DO UPDATE SET metadata_json = CASE
                     WHEN excluded.metadata_json = '{}' THEN asset_observations.metadata_json
                     ELSE excluded.metadata_json END",
                params![
                    unit.chain,
                    position,
                    asset.asset,
                    asset.metadata.to_string()
                ],
            )?;
            observed.push(&asset.asset);
        }
        observed.sort_unstable();
        observed.dedup();
        for asset in observed {
            Self::project_asset(transaction, asset)?;
        }
        let mut accounts: Vec<&str> = unit.accounts.iter().map(String::as_str).collect();
        for transfer in &unit.transfers {
            transaction.execute(
                "INSERT INTO transfers(height_or_seq, chain, kind, direction, account, counterparty,
                    asset, amount, tx_id, ordinal, decoded_json, tx_index)
                 VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                params![
                    signed(transfer.height_or_seq)?,
                    row_chain(&transfer.tx_id),
                    transfer.kind,
                    transfer.direction,
                    transfer.account,
                    transfer.counterparty,
                    transfer.asset,
                    transfer.amount,
                    transfer.tx_id,
                    log_index(transfer.ordinal)?,
                    transfer.decoded.to_string(),
                    transfer.tx_index
                ],
            )?;
            accounts.push(&transfer.account);
        }
        for record in &unit.holders {
            transaction.execute(
                "INSERT INTO holder_records(chain, height, tx_index, log_index, holder, kind,
                    contract, record_id, event, state, tx_id, decoded_json)
                 VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                params![
                    unit.chain,
                    signed(record.position.height)?,
                    record.position.tx_index,
                    record.position.log_index,
                    record.holder,
                    record.kind,
                    record.contract,
                    record.record_id,
                    record.event,
                    record.state,
                    record.tx_id,
                    record.decoded.to_string()
                ],
            )?;
        }
        for event in unit.events.iter().filter(|event| {
            !matches!(
                event.source.as_str(),
                "chain-transaction" | "chain-registry-change"
            )
        }) {
            transaction.execute(
                "INSERT INTO events(height_or_seq, chain, source, name, contract, account, tx_id,
                    ordinal, decoded_json)
                 VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    signed(event.height_or_seq)?,
                    row_chain(&event.tx_id),
                    event.source,
                    event.name,
                    event.contract,
                    event.account,
                    event.tx_id,
                    signed(event.ordinal)?,
                    event.decoded.to_string()
                ],
            )?;
            if let Some(account) = &event.account {
                accounts.push(account);
            }
        }
        let mut nodes = Vec::new();
        for event in &unit.name_events {
            if event.height > unit.boundary {
                return Err(IndexError::Integrity(
                    "name event exceeds unit boundary".to_owned(),
                ));
            }
            transaction.execute(
                "INSERT INTO name_events(chain, position, height, tx_hash, log_index, node,
                    action, from_address, timestamp, data)
                 VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![
                    unit.chain,
                    position,
                    signed(event.height)?,
                    event.tx_hash,
                    signed(event.log_index)?,
                    event.node,
                    event.action,
                    event.from_address,
                    signed(event.timestamp)?,
                    event.data.to_string()
                ],
            )?;
            nodes.push(event.node.clone());
        }
        Self::rebuild_names(transaction, &nodes)?;
        if let Some(timestamp) = unit.names_timestamp {
            transaction.execute(
                "INSERT OR REPLACE INTO name_blocks(position, timestamp) VALUES(?1, ?2)",
                params![position, signed(timestamp)?],
            )?;
            transaction.execute(
                "DELETE FROM name_blocks WHERE position < ?1",
                params![signed(unit.position.saturating_sub(finality_depth))?],
            )?;
        }
        accounts.sort_unstable();
        accounts.dedup();
        for account in accounts {
            transaction.execute(
                "INSERT INTO accounts(chain, account, first_seen, last_seen) VALUES(?1, ?2, ?3, ?3)
                 ON CONFLICT(chain, account) DO UPDATE SET
                   first_seen = MIN(accounts.first_seen, excluded.first_seen),
                   last_seen = MAX(accounts.last_seen, excluded.last_seen)",
                params![unit.chain, account, position],
            )?;
            transaction.execute(
                "INSERT OR IGNORE INTO account_observations(chain, position, account)
                 VALUES(?1, ?2, ?3)",
                params![unit.chain, position, account],
            )?;
        }
        transaction.execute(
            "INSERT OR REPLACE INTO chain_links(chain, position, hash, parent, link, boundary)
             VALUES(?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                unit.chain,
                position,
                unit.hash,
                unit.parent,
                unit.link,
                signed(unit.boundary)?
            ],
        )?;
        let finalized = unit.position.checked_sub(finality_depth);
        let finalized_boundary = match finalized {
            Some(finalized) => Self::link_in(transaction, &unit.chain, finalized)?
                .map(|link| signed(link.boundary))
                .transpose()?,
            None => None,
        };
        if let Some(finalized) = finalized {
            transaction.execute(
                "DELETE FROM chain_links WHERE chain = ?1 AND position < ?2",
                params![unit.chain, signed(finalized)?],
            )?;
        }
        Ok((finalized, finalized_boundary))
    }

    fn rebuild_names(connection: &Connection, nodes: &[String]) -> Result<(), IndexError> {
        let nodes: std::collections::BTreeSet<_> = nodes.iter().collect();
        for node in nodes {
            connection.execute("DELETE FROM names WHERE node = ?1", params![node])?;
            let mut statement = connection.prepare(
                "SELECT data FROM name_events WHERE node = ?1 ORDER BY height, log_index",
            )?;
            let records = statement.query_map(params![node], |row| row.get::<_, String>(0))?;
            let mut state = serde_json::Map::new();
            let mut record_resolver = None;
            let mut found = false;
            for record in records {
                let data: Value = serde_json::from_str(&record?)
                    .map_err(|error| IndexError::Store(format!("name event JSON: {error}")))?;
                let changes = data
                    .get("changes")
                    .and_then(Value::as_object)
                    .ok_or_else(|| {
                        IndexError::Store("name event has no changes object".to_owned())
                    })?;
                if data["contract"] == "names_resolver" {
                    record_resolver = data.get("emitter").cloned();
                }
                state.extend(changes.clone());
                found = true;
            }
            if found {
                // Only the selected resolver's records can confirm either direction.
                if let (Some(selected), Some(emitter)) = (state.get("resolver"), record_resolver) {
                    if selected != &emitter {
                        state.remove("name");
                        state.remove("resolved_address");
                        state.remove("contenthash");
                    }
                }
                // The controller determines the label even if a forward node has a name record.
                if let Some(label) = state.get("label").and_then(Value::as_str) {
                    state.insert("name".to_owned(), json!(format!("{label}.pax")));
                }
                let text = |key: &str| state.get(key).and_then(Value::as_str);
                let registered_at = state
                    .get("registered_at")
                    .and_then(Value::as_u64)
                    .map(signed)
                    .transpose()?;
                connection.execute(
                    "INSERT INTO names(node, label, name, owner, registrant, resolver,
                        resolved_address, contenthash, registered_at, expires_at, token_id)
                     VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                    params![
                        node,
                        text("label"),
                        text("name"),
                        text("owner"),
                        text("registrant"),
                        text("resolver"),
                        text("resolved_address"),
                        text("contenthash"),
                        registered_at,
                        text("expires_at"),
                        text("token_id")
                    ],
                )?;
            }
        }
        Ok(())
    }

    /// Recomputes one asset's observed projection from its surviving
    /// observations: the newest non-empty observed metadata, or none. An
    /// asset no surviving unit observed and no operator configured is
    /// removed.
    fn project_asset(transaction: &Connection, asset: &str) -> Result<(), IndexError> {
        let configured: Option<bool> = transaction
            .query_row(
                "SELECT configured FROM assets WHERE asset = ?1",
                params![asset],
                |row| row.get::<_, i64>(0).map(|flag| flag != 0),
            )
            .optional()?;
        let Some(configured) = configured else {
            return Ok(());
        };
        let observed = transaction
            .query_row(
                "SELECT 1 FROM asset_observations WHERE asset = ?1 LIMIT 1",
                params![asset],
                |_| Ok(()),
            )
            .optional()?
            .is_some();
        if !configured && !observed {
            transaction.execute("DELETE FROM assets WHERE asset = ?1", params![asset])?;
            return Ok(());
        }
        let latest: Option<(String, i64, String)> = transaction
            .query_row(
                "SELECT chain, position, metadata_json FROM asset_observations
                 WHERE asset = ?1 AND metadata_json != '{}'
                 ORDER BY position DESC, chain DESC LIMIT 1",
                params![asset],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?;
        let (chain, position, metadata) = match latest {
            Some((chain, position, metadata)) => (Some(chain), Some(position), metadata),
            None => (None, None, "{}".to_owned()),
        };
        transaction.execute(
            "UPDATE assets SET metadata_json = ?2, observed_chain = ?3, observed_position = ?4
             WHERE asset = ?1",
            params![asset, metadata, chain, position],
        )?;
        Ok(())
    }

    /// Drops every asset and account observation of `chain` above `above`
    /// and recomputes each projection they touched from what survives.
    fn rewind_projections(
        transaction: &Connection,
        chain: &str,
        above: i64,
    ) -> Result<(), IndexError> {
        let assets: Vec<String> = transaction
            .prepare(
                "SELECT DISTINCT asset FROM asset_observations WHERE chain = ?1 AND position > ?2",
            )?
            .query_map(params![chain, above], |row| row.get(0))?
            .collect::<Result<_, _>>()?;
        transaction.execute(
            "DELETE FROM asset_observations WHERE chain = ?1 AND position > ?2",
            params![chain, above],
        )?;
        for asset in &assets {
            Self::project_asset(transaction, asset)?;
        }
        let accounts: Vec<String> = transaction
            .prepare(
                "SELECT DISTINCT account FROM account_observations WHERE chain = ?1 AND position > ?2",
            )?
            .query_map(params![chain, above], |row| row.get(0))?
            .collect::<Result<_, _>>()?;
        transaction.execute(
            "DELETE FROM account_observations WHERE chain = ?1 AND position > ?2",
            params![chain, above],
        )?;
        for account in &accounts {
            let (first, last): (Option<i64>, Option<i64>) = transaction.query_row(
                "SELECT MIN(position), MAX(position) FROM account_observations
                 WHERE chain = ?1 AND account = ?2",
                params![chain, account],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )?;
            match (first, last) {
                (Some(first), Some(last)) => transaction.execute(
                    "UPDATE accounts SET first_seen = ?3, last_seen = ?4
                     WHERE chain = ?1 AND account = ?2",
                    params![chain, account, first, last],
                )?,
                _ => transaction.execute(
                    "DELETE FROM accounts WHERE chain = ?1 AND account = ?2",
                    params![chain, account],
                )?,
            };
        }
        Ok(())
    }

    /// Rolls `chain` back so that `fork` is its newest unit, or to empty
    /// when `fork` is `None`. Refuses to cross the finalized position.
    ///
    /// # Errors
    /// Returns [`IndexError::ReorgBeyondFinality`] when the fork is below the
    /// finalized position and [`IndexError::Store`] on `SQLite` failure.
    #[allow(
        clippy::too_many_lines,
        reason = "Keep the finality checks and every projection deletion in one atomic rollback path."
    )]
    pub fn rollback(&self, chain: &str, fork: Option<u64>) -> Result<(), IndexError> {
        let mut connection = self.lock()?;
        let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let finalized: Option<i64> = transaction
            .query_row(
                "SELECT finalized_position FROM cursors WHERE chain = ?1",
                params![chain],
                |row| row.get(0),
            )
            .optional()?
            .flatten();
        let finalized = finalized.map(unsigned).transpose()?;
        if let Some(final_position) = finalized {
            if fork.is_none_or(|fork| fork < final_position) {
                return Err(IndexError::ReorgBeyondFinality {
                    source: chain.to_owned(),
                    position: fork.unwrap_or(0),
                });
            }
        }
        let above = if let Some(fork) = fork {
            let link = Self::link_in(&transaction, chain, fork)?.ok_or_else(|| {
                IndexError::ReorgBeyondFinality {
                    source: chain.to_owned(),
                    position: fork,
                }
            })?;
            let boundary = signed(link.boundary)?;
            let depth: Option<String> = transaction
                .query_row(
                    "SELECT stability_depth FROM cursors WHERE chain = ?1",
                    params![chain],
                    |row| row.get(0),
                )
                .optional()?
                .flatten();
            let local_boundary = match depth {
                Some(depth) => {
                    let depth = depth.parse::<u64>().map_err(|_| {
                        IndexError::Integrity("invalid retained stability depth".into())
                    })?;
                    match fork.checked_sub(depth) {
                        Some(position) => Self::link_in(&transaction, chain, position)?
                            .map(|link| signed(link.boundary))
                            .transpose()?,
                        None => None,
                    }
                }
                None => None,
            };
            transaction.execute(
                "UPDATE cursors SET finalized_boundary = ?2 WHERE chain = ?1",
                params![chain, local_boundary],
            )?;
            transaction.execute(
                "DELETE FROM transfers WHERE chain = ?1 AND height_or_seq > ?2",
                params![chain, boundary],
            )?;
            transaction.execute(
                "DELETE FROM settlement_evidence WHERE chain = ?1 AND sequence > ?2",
                params![chain, boundary],
            )?;
            transaction.execute(
                "DELETE FROM events WHERE chain = ?1 AND height_or_seq > ?2",
                params![chain, boundary],
            )?;
            transaction.execute(
                "DELETE FROM holder_records WHERE chain = ?1 AND height > ?2",
                params![chain, boundary],
            )?;
            transaction.execute(
                "DELETE FROM chain_links WHERE chain = ?1 AND position > ?2",
                params![chain, signed(fork)?],
            )?;
            transaction.execute(
                "UPDATE cursors SET position = ?2, hash = ?3, updated_at = ?4 WHERE chain = ?1",
                params![chain, signed(fork)?, link.hash, now()],
            )?;
            signed(fork)?
        } else {
            for statement in [
                "DELETE FROM transfers WHERE chain = ?1",
                "DELETE FROM settlement_evidence WHERE chain = ?1",
                "DELETE FROM events WHERE chain = ?1",
                "DELETE FROM holder_records WHERE chain = ?1",
                "DELETE FROM chain_links WHERE chain = ?1",
                "DELETE FROM cursors WHERE chain = ?1",
            ] {
                transaction.execute(statement, params![chain])?;
            }
            -1
        };
        if chain == crate::paxeer::CHAIN {
            transaction.execute(
                "DELETE FROM name_blocks WHERE position > ?1",
                params![above],
            )?;
        }
        let nodes = {
            let mut statement = transaction.prepare(
                "SELECT DISTINCT node FROM name_events WHERE chain = ?1 AND position > ?2",
            )?;
            let nodes = statement
                .query_map(params![chain, above], |row| row.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            nodes
        };
        transaction.execute(
            "DELETE FROM name_events WHERE chain = ?1 AND position > ?2",
            params![chain, above],
        )?;
        for table in ["transfers", "events"] {
            transaction.execute(&format!("DELETE FROM {table} WHERE tx_id IN (SELECT tx_id FROM chain_transactions WHERE source_chain = ?1 AND position > ?2) AND chain IN (SELECT chain FROM chain_transactions WHERE source_chain = ?1 AND position > ?2)"), params![chain, above])?;
        }
        transaction.execute(
            "DELETE FROM chain_transactions WHERE source_chain = ?1 AND position > ?2",
            params![chain, above],
        )?;
        transaction.execute(
            "DELETE FROM chain_registry_events WHERE source_chain = ?1 AND position > ?2",
            params![chain, above],
        )?;
        transaction.execute("DELETE FROM chains", [])?;
        let retained = {
            let mut statement = transaction
                .prepare("SELECT data FROM chain_registry_events ORDER BY position, ordinal")?;
            let data = statement
                .query_map([], |row| row.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            data
        };
        for data in retained {
            let event = serde_json::from_str(&data)
                .map_err(|error| IndexError::Store(format!("chain journal: {error}")))?;
            Self::apply_chain_event(&transaction, &event)?;
        }
        transaction.execute("DELETE FROM chain_activity", [])?;
        transaction.execute(
            "INSERT INTO chain_activity(chain, tx_count, gas_used, last_height)
             SELECT tx.chain, COUNT(*), SUM(tx.gas_used), MAX(tx.position)
             FROM chain_transactions tx JOIN chains ON tx.chain = 'pax:' || chains.id
             GROUP BY tx.chain",
            [],
        )?;
        Self::rebuild_names(&transaction, &nodes)?;
        Self::rewind_projections(&transaction, chain, above)?;
        transaction.commit()?;
        Ok(())
    }

    fn insert_chain_in(connection: &Connection, row: &ChainRecord) -> Result<(), IndexError> {
        connection.execute("INSERT INTO chains(id, name, operator, status, chain_id, created_height, bond, gas_allowance, byte_allowance, fee_share_bps) VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![row.id, row.name, row.operator, row.status, signed(row.chain_id)?, signed(row.created_height)?, row.bond, signed(row.gas_allowance)?, signed(row.byte_allowance)?, row.fee_share_bps])?;
        Ok(())
    }

    /// Inserts one chain registry record.
    ///
    /// # Errors
    /// Returns `IndexError::Store` for a database or mutex failure, duplicate record,
    /// or a numeric field outside the signed storage range.
    pub fn insert_chain(&self, row: &ChainRecord) -> Result<(), IndexError> {
        Self::insert_chain_in(&*self.lock()?, row)
    }

    fn apply_chain_event(connection: &Connection, event: &ChainRow) -> Result<(), IndexError> {
        let changed = match event {
            ChainRow::Created(row) => return Self::insert_chain_in(connection, row),
            ChainRow::Status { id, status } => connection.execute(
                "UPDATE chains SET status = ?2 WHERE id = ?1",
                params![id, status],
            )?,
            ChainRow::Operator { id, operator } => connection.execute(
                "UPDATE chains SET operator = ?2 WHERE id = ?1",
                params![id, operator],
            )?,
            ChainRow::Funded { id, amount } => {
                let old: String =
                    connection.query_row("SELECT bond FROM chains WHERE id = ?1", [id], |row| {
                        row.get(0)
                    })?;
                let sum = add_bond(&old, amount)?;
                connection.execute(
                    "UPDATE chains SET bond = ?2 WHERE id = ?1",
                    params![id, sum],
                )?
            }
        };
        if changed != 1 {
            return Err(IndexError::Integrity(
                "chain update references an unknown chain".to_owned(),
            ));
        }
        Ok(())
    }

    /// Updates the status of one existing chain.
    ///
    /// # Errors
    /// Returns `IndexError::Integrity` for an invalid status or unknown chain,
    /// or `IndexError::Store` for a database or mutex failure.
    pub fn update_chain_status(&self, id: u32, status: &str) -> Result<(), IndexError> {
        if !matches!(
            status,
            "active" | "paused" | "governance_paused" | "retired"
        ) {
            return Err(IndexError::Integrity("invalid chain status".to_owned()));
        }
        Self::apply_chain_event(
            &*self.lock()?,
            &ChainRow::Status {
                id,
                status: status.to_owned(),
            },
        )
    }

    /// Adds a decimal amount to an existing chain's bond.
    ///
    /// # Errors
    /// Returns `IndexError::Integrity` for a malformed decimal bond or amount,
    /// or a sum exceeding the 256-bit unsigned range,
    /// or `IndexError::Store` for a missing chain, database or mutex failure.
    pub fn update_chain_bond(&self, id: u32, amount: &str) -> Result<(), IndexError> {
        Self::apply_chain_event(
            &*self.lock()?,
            &ChainRow::Funded {
                id,
                amount: amount.to_owned(),
            },
        )
    }

    /// Sets the canonical lowercase operator address of an existing chain.
    ///
    /// # Errors
    /// Returns `IndexError::Decode` for an invalid 20-byte hexadecimal address,
    /// `IndexError::Integrity` for an unknown chain, or `IndexError::Store`
    /// for a database or mutex failure.
    pub fn update_chain_operator(&self, id: u32, operator: &str) -> Result<(), IndexError> {
        crate::codec::unhex_fixed::<20>(operator)?;
        Self::apply_chain_event(
            &*self.lock()?,
            &ChainRow::Operator {
                id,
                operator: operator.to_ascii_lowercase(),
            },
        )
    }

    /// Reads one chain by registry ID.
    ///
    /// # Errors
    /// Returns `IndexError::Store` for database, column decoding or mutex failures.
    pub fn chain(&self, id: u32) -> Result<Option<ChainRecord>, IndexError> {
        Ok(self
            .lock()?
            .query_row("SELECT * FROM chains WHERE id = ?1", [id], chain_record)
            .optional()?)
    }

    /// Reads one chain by its exact registered name.
    ///
    /// # Errors
    /// Returns `IndexError::Store` for database, column decoding or mutex failures.
    pub fn chain_by_name(&self, name: &str) -> Result<Option<ChainRecord>, IndexError> {
        Ok(self
            .lock()?
            .query_row("SELECT * FROM chains WHERE name = ?1", [name], chain_record)
            .optional()?)
    }

    /// Reads every registered chain in ID order.
    ///
    /// # Errors
    /// Returns `IndexError::Store` for database, column decoding or mutex failures.
    pub fn chains(&self) -> Result<Vec<ChainRecord>, IndexError> {
        let connection = self.lock()?;
        let mut statement = connection.prepare("SELECT * FROM chains ORDER BY id")?;
        let rows = statement
            .query_map([], chain_record)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    /// Reads a chain's transaction count, gas usage and last indexed height.
    ///
    /// # Errors
    /// Returns `IndexError::Store` for database, column decoding or mutex failures.
    pub fn chain_summary(&self, id: u32) -> Result<Value, IndexError> {
        let activity = self
            .lock()?
            .query_row(
                "SELECT tx_count, gas_used, last_height FROM chain_activity WHERE chain = ?1",
                [format!("pax:{id}")],
                |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, i64>(1)?,
                        row.get::<_, i64>(2)?,
                    ))
                },
            )
            .optional()?
            .unwrap_or((0, 0, 0));
        Ok(
            json!({"id": id, "tx_count": activity.0, "gas_used": activity.1,
            "last_height": activity.2}),
        )
    }

    /// Pages one chain's events or transfers after a row cursor.
    ///
    /// # Errors
    /// Returns `IndexError::Store` for database, mutex or row decoding failures,
    /// or a cursor or fetch size outside the signed storage range.
    pub fn chain_page(
        &self,
        id: u32,
        events: bool,
        cursor: Option<u64>,
        limit: usize,
        kind: Option<&str>,
    ) -> Result<Page, IndexError> {
        let connection = self.lock()?;
        let chain = format!("pax:{id}");
        let finality = Self::finality(&connection)?;
        let sql = if events {
            "SELECT id, height_or_seq, chain, source, name, contract, account, tx_id, ordinal, decoded_json FROM events WHERE chain = ?1 AND id > ?2 AND (?3 IS NULL OR name = ?3) ORDER BY id LIMIT ?4"
        } else {
            "SELECT id, height_or_seq, chain, kind, direction, account, counterparty, asset, amount, tx_id, ordinal, decoded_json, NULL, tx_index FROM transfers WHERE chain = ?1 AND id > ?2 AND (?3 IS NULL OR kind = ?3) ORDER BY id LIMIT ?4"
        };
        let mut statement = connection.prepare(sql)?;
        let mut rows = statement.query_map(params![chain, signed(cursor.unwrap_or(0))?, kind, signed(limit.max(1).saturating_add(1) as u64)?], |row| {
            if !events { return Self::transfer_document(row, &finality); }
            let decoded: String = row.get(9)?;
            Ok(json!({"id": row.get::<_, i64>(0)?.to_string(), "height_or_seq": row.get::<_, i64>(1)?.to_string(),
                "chain": row.get::<_, String>(2)?, "source": row.get::<_, String>(3)?, "name": row.get::<_, String>(4)?,
                "contract": row.get::<_, Option<String>>(5)?, "account": row.get::<_, Option<String>>(6)?,
                "tx_id": row.get::<_, String>(7)?, "ordinal": row.get::<_, i64>(8)?.to_string(), "decoded": parse_json(&decoded)}))
        })?.collect::<Result<Vec<_>, _>>()?;
        let more = rows.len() > limit.max(1);
        rows.truncate(limit.max(1));
        let next_cursor = if more {
            rows.last()
                .and_then(|row| row["id"].as_str())
                .map(str::to_owned)
        } else {
            None
        };
        Ok(Page {
            items: rows,
            next_cursor,
        })
    }

    /// True when `address` is registered as a pointer contract.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] on `SQLite` failure.
    pub fn is_pointer(&self, address: &str) -> Result<bool, IndexError> {
        let connection = self.lock()?;
        Ok(connection
            .query_row(
                "SELECT 1 FROM assets WHERE address = ?1 AND kind = 'pointer'",
                params![address],
                |_| Ok(()),
            )
            .optional()?
            .is_some())
    }

    /// Registers operator-declared assets (for example pointer contracts)
    /// outside any unit. Their metadata is recorded as configured, apart
    /// from anything units observe, and rollback never removes them.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] on `SQLite` failure; nothing is written.
    pub fn register_assets(&self, assets: &[AssetRow]) -> Result<(), IndexError> {
        let mut connection = self.lock()?;
        let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        for asset in assets {
            transaction.execute(
                "INSERT INTO assets(asset, chain, kind, address, denom, first_seen, metadata_json,
                    configured, configured_metadata_json)
                 VALUES(?1, ?2, ?3, ?4, ?5, ?6, '{}', 1, ?7)
                 ON CONFLICT(asset) DO UPDATE SET kind = excluded.kind,
                   address = excluded.address, denom = excluded.denom, configured = 1,
                   configured_metadata_json = excluded.configured_metadata_json",
                params![
                    asset.asset,
                    asset.chain,
                    asset.kind,
                    asset.address,
                    asset.denom,
                    now(),
                    asset.metadata.to_string()
                ],
            )?;
        }
        transaction.commit()?;
        Ok(())
    }

    /// Oldest-first transfer history of `account`'s indexed rows, paged
    /// strictly after `cursor`. See [`Store::merged_history`] for the
    /// paging rules.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] on `SQLite` failure.
    pub fn history(
        &self,
        account: &str,
        cursor: Option<Position>,
        limit: usize,
        kind: Option<&str>,
    ) -> Result<Page, IndexError> {
        self.history_page(account, cursor, limit, kind, false)
    }

    /// Whether the explorer history of `account` has been imported in full.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] on `SQLite` failure.
    pub fn explorer_imported(&self, account: &str) -> Result<bool, IndexError> {
        let connection = self.lock()?;
        Ok(connection
            .query_row(
                "SELECT 1 FROM explorer_accounts WHERE account = ?1",
                params![account],
                |_| Ok(()),
            )
            .optional()?
            .is_some())
    }

    /// The saved next-page query for an unfinished explorer feed.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] on `SQLite` failure.
    pub fn explorer_progress(
        &self,
        account: &str,
        feed: &str,
    ) -> Result<Option<String>, IndexError> {
        let connection = self.lock()?;
        Ok(connection
            .query_row(
                "SELECT next_query FROM explorer_progress WHERE account = ?1 AND feed = ?2",
                params![account, feed],
                |row| row.get::<_, Option<String>>(0),
            )
            .optional()?
            .flatten())
    }

    pub(crate) fn explorer_feed_complete(
        &self,
        account: &str,
        feed: &str,
    ) -> Result<bool, IndexError> {
        let connection = self.lock()?;
        Ok(connection
            .query_row(
                "SELECT 1 FROM explorer_progress WHERE account = ?1 AND feed = ?2 AND next_query IS NULL",
                params![account, feed],
                |_| Ok(()),
            )
            .optional()?
            .is_some())
    }

    /// Persists the explorer rows of `account` (idempotently) and, when
    /// `complete`, records that its explorer history is imported in full.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] on `SQLite` failure or an out-of-range key.
    pub fn import_explorer(
        &self,
        account: &str,
        rows: &[(u64, TransferRow)],
        progress: &[(&str, Option<String>)],
        complete: bool,
    ) -> Result<(), IndexError> {
        let mut connection = self.lock()?;
        let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        for (key, row) in rows {
            if *key >= EXPLORER_KEY_LIMIT {
                return Err(IndexError::Store(format!(
                    "explorer key {key} out of range"
                )));
            }
            transaction.execute(
                "INSERT OR IGNORE INTO explorer_transfers(account, key, height_or_seq, kind, direction,
                     counterparty, asset, amount, tx_id, ordinal, decoded_json, tx_index)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                params![
                    account,
                    signed(*key)?,
                    signed(row.height_or_seq)?,
                    row.kind,
                    row.direction,
                    row.counterparty,
                    row.asset,
                    row.amount,
                    row.tx_id,
                    log_index(row.ordinal)?,
                    row.decoded.to_string(),
                    row.tx_index,
                ],
            )?;
        }
        for (feed, next_query) in progress {
            transaction.execute(
                "INSERT OR REPLACE INTO explorer_progress(account, feed, next_query) VALUES (?1, ?2, ?3)",
                params![account, feed, next_query],
            )?;
        }
        if complete {
            transaction.execute(
                "DELETE FROM explorer_progress WHERE account = ?1",
                params![account],
            )?;
            transaction.execute(
                "INSERT OR REPLACE INTO explorer_accounts(account, imported_at) VALUES (?1, ?2)",
                params![account, now()],
            )?;
        }
        transaction.commit()?;
        Ok(())
    }

    /// One page of `account` history over the indexed rows and the
    /// explorer-imported rows together, in `(height, tx_index, log_index)`
    /// order, strictly after `cursor`. `next_cursor` is the position of the
    /// page's last row when more rows follow. Rows that share one position
    /// (the two legs of a self-transfer) never straddle a page boundary, so
    /// a page may exceed `limit` by the rest of its last position's rows; a
    /// `limit` of 0 reads as 1.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] on `SQLite` failure.
    pub fn merged_history(
        &self,
        account: &str,
        cursor: Option<Position>,
        limit: usize,
        kind: Option<&str>,
    ) -> Result<Page, IndexError> {
        self.history_page(account, cursor, limit, kind, true)
    }

    fn history_page(
        &self,
        account: &str,
        cursor: Option<Position>,
        limit: usize,
        kind: Option<&str>,
        explorer: bool,
    ) -> Result<Page, IndexError> {
        let limit = limit.max(1);
        let connection = self.lock()?;
        let finality = Self::finality(&connection)?;
        let query = HistoryQuery {
            connection: &connection,
            finality: &finality,
            account,
            kind,
            explorer,
        };
        let mut rows = query.after(cursor, limit.saturating_add(1))?;
        let mut next_cursor = None;
        if let (Some((boundary, _)), Some((following, _))) = (rows.get(limit - 1), rows.get(limit))
        {
            let boundary = *boundary;
            let more = if *following > boundary {
                rows.truncate(limit);
                true
            } else {
                rows.retain(|(position, _)| *position < boundary);
                rows.extend(query.at(boundary)?);
                !query.after(Some(boundary), 1)?.is_empty()
            };
            next_cursor = more.then(|| boundary.encode());
        }
        Ok(Page {
            items: rows.into_iter().map(|(_, value)| value).collect(),
            next_cursor,
        })
    }

    /// One page of `holder`'s budget or grant records (`kind`, or both),
    /// one item per record at the position of its first event, carrying the
    /// state its latest event left, paged strictly after `cursor`.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] on `SQLite` failure.
    pub fn holder_records(
        &self,
        holder: &str,
        kind: Option<&str>,
        cursor: Option<Position>,
        limit: usize,
    ) -> Result<Page, IndexError> {
        let limit = limit.max(1);
        let connection = self.lock()?;
        let boundary = Self::finality(&connection)?
            .into_iter()
            .find(|(chain, _)| chain == crate::paxeer::CHAIN)
            .and_then(|(_, boundary)| boundary);
        let mut statement = connection.prepare(
            "WITH ranked AS (
                SELECT height, tx_index, log_index, kind, contract, record_id, event, state, tx_id,
                    decoded_json,
                    ROW_NUMBER() OVER (PARTITION BY contract, record_id
                        ORDER BY height, tx_index, log_index) AS opened_rank,
                    ROW_NUMBER() OVER (PARTITION BY contract, record_id
                        ORDER BY height DESC, tx_index DESC, log_index DESC) AS latest_rank
                FROM holder_records WHERE chain = ?1 AND holder = ?2 AND (?3 IS NULL OR kind = ?3)
             )
             SELECT opened.height, opened.tx_index, opened.log_index, opened.event, opened.state,
                 opened.tx_id, opened.decoded_json, opened.kind, opened.contract, opened.record_id,
                 latest.height, latest.tx_index, latest.log_index, latest.event, latest.state,
                 latest.tx_id, latest.decoded_json
             FROM ranked opened JOIN ranked latest ON latest.contract = opened.contract
                 AND latest.record_id = opened.record_id AND latest.latest_rank = 1
             WHERE opened.opened_rank = 1 AND (?4 IS NULL
                 OR (opened.height, opened.tx_index, opened.log_index) > (?4, ?5, ?6))
             ORDER BY opened.height, opened.tx_index, opened.log_index LIMIT ?7",
        )?;
        let (height, tx_index, log_index) = cursor.map_or(Ok((None, None, None)), |cursor| {
            Ok::<_, IndexError>((
                Some(signed(cursor.height)?),
                Some(cursor.tx_index),
                Some(cursor.log_index),
            ))
        })?;
        let fetch = i64::try_from(limit.saturating_add(1)).unwrap_or(i64::MAX);
        let raw = statement
            .query_map(
                params![
                    crate::paxeer::CHAIN,
                    holder,
                    kind,
                    height,
                    tx_index,
                    log_index,
                    fetch
                ],
                |row| {
                    Ok((
                        row.get::<_, String>(7)?,
                        row.get::<_, String>(8)?,
                        row.get::<_, String>(9)?,
                        RecordEvent::read(row, 0)?,
                        RecordEvent::read(row, 10)?,
                    ))
                },
            )?
            .collect::<Result<Vec<_>, _>>()?;
        let mut rows = Vec::with_capacity(raw.len());
        for (kind, contract, record_id, opened, latest) in raw {
            let position = opened.position()?;
            let final_record = boundary.is_some_and(|boundary| latest.height <= boundary);
            rows.push((
                position,
                json!({
                    "kind": kind,
                    "contract": contract,
                    "record_id": record_id,
                    "holder": holder,
                    "state": latest.state,
                    "final": final_record,
                    "final_basis": STABILITY_SOURCE,
                    "stability": {
                        "level": if final_record { "depth_stable" } else { "reversible" },
                        "source": STABILITY_SOURCE,
                        "finalized_boundary": boundary.map(|boundary| boundary.to_string()),
                    },
                    "opened": opened.document()?,
                    "latest": latest.document()?,
                }),
            ));
        }
        let more = rows.len() > limit;
        rows.truncate(limit);
        let next_cursor = if more {
            rows.last().map(|(position, _)| position.encode())
        } else {
            None
        };
        Ok(Page {
            items: rows.into_iter().map(|(_, value)| value).collect(),
            next_cursor,
        })
    }

    fn finality(connection: &Connection) -> Result<Vec<(String, Option<i64>)>, IndexError> {
        let mut statement = connection.prepare("SELECT chain, finalized_boundary FROM cursors")?;
        let rows = statement
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    fn transfer_document(
        row: &Row<'_>,
        finality: &[(String, Option<i64>)],
    ) -> rusqlite::Result<Value> {
        let id: i64 = row.get(0)?;
        let position: i64 = row.get(1)?;
        let chain: String = row.get(2)?;
        let source_chain = if chain.starts_with("pax:") {
            crate::paxeer::CHAIN
        } else {
            chain.as_str()
        };
        let boundary = finality
            .iter()
            .find(|(name, _)| name == source_chain)
            .and_then(|(_, boundary)| *boundary);
        let final_row = boundary.is_some_and(|boundary| position <= boundary);
        let decoded: String = row.get(11)?;
        Ok(json!({
            "id": id.to_string(),
            "height_or_seq": position.to_string(),
            "tx_index": row.get::<_, i64>(13)?.to_string(),
            "log_index": (row.get::<_, i64>(10)?.max(1) - 1).to_string(),
            "chain": chain,
            "kind": row.get::<_, String>(3)?,
            "direction": row.get::<_, String>(4)?,
            "account": row.get::<_, String>(5)?,
            "counterparty": row.get::<_, Option<String>>(6)?,
            "asset": row.get::<_, String>(7)?,
            "amount": row.get::<_, String>(8)?,
            "tx_id": row.get::<_, String>(9)?,
            "ordinal": row.get::<_, i64>(10)?.to_string(),
            "final": final_row,
            "final_basis": STABILITY_SOURCE,
            "stability": {
                "level": if final_row { "depth_stable" } else { "reversible" },
                "source": STABILITY_SOURCE,
                "finalized_boundary": boundary.map(|boundary| boundary.to_string()),
            },
            "settlement": {"level": SETTLEMENT_UNVERIFIED, "source": Value::Null, "reason": SETTLEMENT_UNAVAILABLE_REASON},
            "decoded": parse_json(&decoded),
        }))
    }

    /// One explorer-imported row in the [`HISTORY_ROWS`] column layout.
    fn explorer_document(row: &Row<'_>) -> rusqlite::Result<Value> {
        let decoded: String = row.get(11)?;
        Ok(json!({
            "id": format!("explorer:{}", row.get::<_, i64>(0)?),
            "height_or_seq": row.get::<_, i64>(1)?.to_string(),
            "tx_index": row.get::<_, i64>(13)?.to_string(),
            "log_index": (row.get::<_, i64>(10)?.max(1) - 1).to_string(),
            "chain": crate::paxeer::CHAIN,
            "kind": row.get::<_, String>(3)?,
            "direction": row.get::<_, String>(4)?,
            "account": row.get::<_, String>(5)?,
            "counterparty": row.get::<_, Option<String>>(6)?,
            "asset": row.get::<_, String>(7)?,
            "amount": row.get::<_, String>(8)?,
            "tx_id": row.get::<_, String>(9)?,
            "ordinal": row.get::<_, i64>(10)?.to_string(),
            "final": true,
            "final_basis": EXPLORER_SOURCE,
            "stability": {
                "level": "explorer_recorded",
                "source": EXPLORER_SOURCE,
                "finalized_boundary": Value::Null,
            },
            "settlement": {"level": SETTLEMENT_UNVERIFIED, "source": Value::Null, "reason": SETTLEMENT_UNAVAILABLE_REASON},
            "decoded": parse_json(&decoded),
        }))
    }

    fn query_names(
        connection: &Connection,
        filter: &str,
        parameters: impl rusqlite::Params,
        order: NameOrder,
    ) -> Result<Vec<NameRecord>, IndexError> {
        let mut candidates = connection.prepare(&format!(
            "SELECT n.node FROM names n WHERE n.label IS NOT NULL AND n.name IS NOT NULL
                AND n.owner IS NOT NULL AND ({filter}) LIMIT {fetch}",
            fetch = MAXIMUM_NAME_RESULTS + 1,
        ))?;
        let nodes = candidates
            .query_map(parameters, |row| row.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        if nodes.len() > MAXIMUM_NAME_RESULTS {
            return Err(IndexError::NameResultLimit);
        }
        let mut statement = connection.prepare(&format!(
            "SELECT n.node, n.name, n.owner, n.registrant,
                COALESCE(n.resolver, (
                    SELECT json_extract(e.decoded_json, '$.address')
                    FROM name_events ne JOIN events e ON e.chain = ne.chain
                        AND e.tx_id = ne.tx_hash
                        AND json_extract(e.decoded_json, '$.log_index') = CAST(ne.log_index AS TEXT)
                    WHERE ne.node = n.node AND e.contract = 'names_resolver'
                    ORDER BY ne.height DESC, ne.log_index DESC LIMIT 1)),
                n.resolved_address,
                strftime('%Y-%m-%dT%H:%M:%SZ', n.registered_at, 'unixepoch'),
                strftime('%Y-%m-%dT%H:%M:%SZ', n.expires_at, 'unixepoch'),
                n.token_id, (
                    SELECT json_extract(e.decoded_json, '$.address')
                    FROM name_events ne JOIN events e ON e.chain = ne.chain
                        AND e.tx_id = ne.tx_hash
                        AND json_extract(e.decoded_json, '$.log_index') = CAST(ne.log_index AS TEXT)
                    WHERE ne.node = n.node AND e.contract = 'names_registrar'
                    ORDER BY ne.height DESC, ne.log_index DESC LIMIT 1),
                COALESCE(CAST(n.expires_at AS INTEGER) > (SELECT current_time_s FROM name_clock), 0)
             FROM names n WHERE n.node IN (SELECT value FROM json_each(?1))
             ORDER BY n.registered_at {direction}, n.node {direction}",
            direction = order.sql(),
        ))?;
        let records = statement.query_map(params![json!(nodes).to_string()], |row| {
            Ok(NameRecord {
                node: row.get(0)?,
                name: row.get::<_, String>(1)?.to_ascii_lowercase(),
                owner: row.get(2)?,
                registrant: row.get(3)?,
                resolver: row.get(4)?,
                resolved_address: row.get(5)?,
                registration_date: row.get(6)?,
                expiry_date: row.get(7)?,
                token_id: row.get(8)?,
                registrar: row.get(9)?,
                active: row.get(10)?,
            })
        })?;
        Ok(records.collect::<Result<Vec<_>, _>>()?)
    }

    /// Reads the complete name portfolio of an owner in registration order.
    ///
    /// # Errors
    /// Returns `IndexError::NameResultLimit` if the complete result exceeds
    /// `MAXIMUM_NAME_RESULTS`, or `IndexError::Store` for database, column
    /// decoding or mutex failures.
    pub fn names_owned_by(
        &self,
        address: &str,
        only_active: bool,
        order: NameOrder,
    ) -> Result<Vec<NameRecord>, IndexError> {
        Self::query_names(
            &*self.lock()?,
            if only_active {
                "lower(n.owner) = lower(?1) AND CAST(n.expires_at AS INTEGER) > (SELECT current_time_s FROM name_clock)"
            } else {
                "lower(n.owner) = lower(?1)"
            },
            params![address],
            order,
        )
    }

    /// Reads all names resolving to an address in registration order.
    ///
    /// # Errors
    /// Returns `IndexError::NameResultLimit` if the complete result exceeds
    /// `MAXIMUM_NAME_RESULTS`, or `IndexError::Store` for database, column
    /// decoding or mutex failures.
    pub fn names_resolving_to(
        &self,
        address: &str,
        only_active: bool,
        order: NameOrder,
    ) -> Result<Vec<NameRecord>, IndexError> {
        Self::query_names(
            &*self.lock()?,
            if only_active {
                "lower(n.resolved_address) = lower(?1) AND CAST(n.expires_at AS INTEGER) > (SELECT current_time_s FROM name_clock)"
            } else {
                "lower(n.resolved_address) = lower(?1)"
            },
            params![address],
            order,
        )
    }

    /// Reads a page of registered names and indicates whether another page exists.
    ///
    /// # Errors
    /// Returns an error if the query or record decoding fails.
    pub fn names_page(
        &self,
        active: bool,
        order: NameOrder,
        offset: u32,
        limit: usize,
    ) -> Result<(Vec<NameRecord>, bool), IndexError> {
        let connection = self.lock()?;
        let filter = if active {
            "AND CAST(expires_at AS INTEGER) > (SELECT current_time_s FROM name_clock)"
        } else {
            ""
        };
        let mut statement = connection.prepare(&format!(
            "SELECT node FROM names WHERE label IS NOT NULL AND name IS NOT NULL AND owner IS NOT NULL
             {filter} ORDER BY registered_at {direction}, node {direction} LIMIT ?1 OFFSET ?2",
            direction = order.sql()
        ))?;
        let mut nodes = statement
            .query_map(params![limit + 1, offset], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        let more = nodes.len() > limit;
        nodes.truncate(limit);
        let records = Self::query_names(
            &connection,
            "n.node IN (SELECT value FROM json_each(?1))",
            params![json!(nodes).to_string()],
            order,
        )?;
        Ok((records, more))
    }

    /// Last atomic names projection, including empty blocks. Require the
    /// registry delegation as evidence that replay included deployment.
    ///
    /// # Errors
    /// Returns an error if the database cannot answer.
    pub fn names_height(&self) -> Result<Option<u64>, IndexError> {
        let connection = self.lock()?;
        let height: Option<i64> =
            connection.query_row("SELECT MAX(position) FROM name_blocks", [], |row| {
                row.get(0)
            })?;
        height.map(unsigned).transpose()
    }

    /// Reads a name case-insensitively, adding the `.pax` suffix when absent.
    ///
    /// # Errors
    /// Returns `IndexError::NameResultLimit` if candidate names exceed
    /// `MAXIMUM_NAME_RESULTS`, or `IndexError::Store` for database, column
    /// decoding or mutex failures.
    #[allow(
        clippy::case_sensitive_file_extension_comparisons,
        reason = "The suffix is a name-service domain, not a file extension; the name is already ASCII lowercase."
    )]
    pub fn name(&self, name: &str) -> Result<Option<NameRecord>, IndexError> {
        let name = name.to_ascii_lowercase();
        let name = if name.ends_with(".pax") {
            name
        } else {
            format!("{name}.pax")
        };
        Ok(Self::query_names(
            &*self.lock()?,
            "lower(n.name) = ?1",
            params![name],
            NameOrder::Desc,
        )?
        .into_iter()
        .next())
    }

    /// Reads the complete event history of a name node in height and log order.
    ///
    /// # Errors
    /// Returns `IndexError::NameResultLimit` if the history exceeds
    /// `MAXIMUM_NAME_RESULTS`, or `IndexError::Store` for database, column
    /// decoding or mutex failures.
    pub fn name_events(&self, node: &str, order: NameOrder) -> Result<Vec<Value>, IndexError> {
        let connection = self.lock()?;
        let mut statement = connection.prepare(&format!(
            "SELECT tx_hash, strftime('%Y-%m-%dT%H:%M:%SZ', timestamp, 'unixepoch'),
                from_address, action FROM name_events WHERE node = ?1
             ORDER BY height {direction}, log_index {direction} LIMIT {fetch}",
            direction = order.sql(),
            fetch = MAXIMUM_NAME_RESULTS + 1,
        ))?;
        let events = statement.query_map(params![node], |row| {
            Ok(json!({
                "transaction_hash": row.get::<_, String>(0)?,
                "timestamp": row.get::<_, String>(1)?,
                "from_address": {"hash": row.get::<_, String>(2)?},
                "action": row.get::<_, String>(3)?,
            }))
        })?;
        let events = events.collect::<Result<Vec<_>, _>>()?;
        if events.len() > MAXIMUM_NAME_RESULTS {
            return Err(IndexError::NameResultLimit);
        }
        Ok(events)
    }

    /// Resolves an address through its active, forward-confirmed reverse record.
    ///
    /// # Errors
    /// Returns an error for an invalid address or a failed store read.
    pub fn name_for_address(&self, address: &str) -> Result<Option<NameRecord>, IndexError> {
        let connection = self.lock()?;
        let matches = Self::primary_nodes(&connection, [address])?;
        let Some((node, _, _)) = matches.first() else {
            return Ok(None);
        };
        Ok(
            Self::query_names(&connection, "n.node = ?1", params![node], NameOrder::Desc)?
                .into_iter()
                .next(),
        )
    }

    // Share the binding check with the single-address endpoint. The JSON object
    // keeps the parameter count fixed even for a page with nested transfers.
    fn primary_nodes<'a>(
        connection: &Connection,
        addresses: impl IntoIterator<Item = &'a str>,
    ) -> Result<Vec<(String, String, String)>, IndexError> {
        let mut requests = serde_json::Map::new();
        for address in addresses {
            let reverse = crate::names::reverse_node(address)
                .ok_or_else(|| IndexError::Decode("invalid names address".to_owned()))?;
            requests.insert(
                crate::codec::hex0x(&reverse),
                json!(address.to_ascii_lowercase()),
            );
        }
        let mut statement = connection.prepare(
            "SELECT n.node, n.name, request.value
             FROM json_each(?1) request
             JOIN names r ON r.node = request.key
             JOIN names n ON lower(n.name) = lower(r.name)
             WHERE n.label IS NOT NULL AND n.name IS NOT NULL AND n.owner IS NOT NULL
               AND lower(n.resolved_address) = request.value
               AND CAST(n.expires_at AS INTEGER) > (SELECT current_time_s FROM name_clock)",
        )?;
        let rows = statement.query_map(params![Value::Object(requests).to_string()], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// Returns confirmed names keyed by checksummed address, with one query.
    ///
    /// # Errors
    /// Returns an error for invalid addresses or a failed store read.
    pub fn primary_names_for_addresses(
        &self,
        addresses: &std::collections::HashSet<String>,
    ) -> Result<std::collections::BTreeMap<String, String>, IndexError> {
        let rows = Self::primary_nodes(&*self.lock()?, addresses.iter().map(String::as_str))?;
        rows.into_iter()
            .map(|(_, name, address)| {
                let key = crate::codec::checksum_address(&address)
                    .ok_or_else(|| IndexError::Decode("invalid names address".to_owned()))?;
                Ok((key, name))
            })
            .collect()
    }

    /// Every event row of `chain`, oldest first, for inspection and tests.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] on `SQLite` failure.
    pub fn events(&self, chain: &str) -> Result<Vec<Value>, IndexError> {
        let connection = self.lock()?;
        let mut statement = connection.prepare(
            "SELECT height_or_seq, source, name, contract, account, tx_id, ordinal, decoded_json
             FROM events WHERE chain = ?1 ORDER BY id",
        )?;
        let rows = statement
            .query_map(params![chain], |row| {
                let decoded: String = row.get(7)?;
                Ok(json!({
                    "height_or_seq": row.get::<_, i64>(0)?.to_string(),
                    "source": row.get::<_, String>(1)?,
                    "name": row.get::<_, String>(2)?,
                    "contract": row.get::<_, Option<String>>(3)?,
                    "account": row.get::<_, Option<String>>(4)?,
                    "tx_id": row.get::<_, String>(5)?,
                    "ordinal": row.get::<_, i64>(6)?.to_string(),
                    "decoded": parse_json(&decoded),
                }))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    /// Every transfer row of `chain`, oldest first.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] on `SQLite` failure.
    pub fn transfers(&self, chain: &str) -> Result<Vec<Value>, IndexError> {
        let connection = self.lock()?;
        let finality = Self::finality(&connection)?;
        let mut statement = connection.prepare(
            "SELECT id, height_or_seq, chain, kind, direction, account, counterparty, asset, amount,
                tx_id, ordinal, decoded_json,
                NULL,
                tx_index
             FROM transfers WHERE chain = ?1 ORDER BY id",
        )?;
        let rows = statement
            .query_map(params![chain], |row| {
                Self::transfer_document(row, &finality)
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    /// Whether `account` has been seen on `chain`.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] on `SQLite` failure.
    pub fn account_known(&self, chain: &str, account: &str) -> Result<bool, IndexError> {
        let connection = self.lock()?;
        Ok(connection
            .query_row(
                "SELECT 1 FROM accounts WHERE chain = ?1 AND account = ?2",
                params![chain, account],
                |_| Ok(()),
            )
            .optional()?
            .is_some())
    }

    /// One asset as served: `metadata` is the effective value and
    /// `metadata_provenance` says whether it was observed in a canonical
    /// unit or declared by configuration; both sources are also served
    /// separately.
    fn asset_document(row: &Row<'_>) -> rusqlite::Result<(i64, Value)> {
        let observed = parse_json(&row.get::<_, String>(7)?);
        let configured = row.get::<_, i64>(8)? != 0;
        let configured_metadata = row
            .get::<_, Option<String>>(9)?
            .map_or(Value::Null, |text| parse_json(&text));
        let observed_at = match (
            row.get::<_, Option<String>>(10)?,
            row.get::<_, Option<i64>>(11)?,
        ) {
            (Some(chain), Some(position)) => {
                json!({ "chain": chain, "position": position.to_string() })
            }
            _ => Value::Null,
        };
        let has_observed = observed
            .as_object()
            .is_some_and(|object| !object.is_empty());
        let has_configured = configured_metadata
            .as_object()
            .is_some_and(|object| !object.is_empty());
        let (metadata, provenance) = if has_observed {
            (observed.clone(), "observed")
        } else if has_configured {
            (configured_metadata.clone(), "configured")
        } else {
            (json!({}), "none")
        };
        Ok((
            row.get(0)?,
            json!({
                "asset": row.get::<_, String>(1)?,
                "chain": row.get::<_, String>(2)?,
                "kind": row.get::<_, String>(3)?,
                "address": row.get::<_, Option<String>>(4)?,
                "denom": row.get::<_, Option<String>>(5)?,
                "first_seen": row.get::<_, i64>(6)?.to_string(),
                "metadata": metadata,
                "metadata_provenance": provenance,
                "configured": configured,
                "configured_metadata": configured_metadata,
                "observed_metadata": observed,
                "observed_at": observed_at,
            }),
        ))
    }

    /// Assets in registration order.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] on `SQLite` failure.
    pub fn assets(&self, cursor: Option<u64>, limit: usize) -> Result<Page, IndexError> {
        let connection = self.lock()?;
        let lower = cursor.map_or(Ok(0), signed)?;
        let fetch = i64::try_from(limit.saturating_add(1)).unwrap_or(i64::MAX);
        let mut statement = connection.prepare(
            "SELECT rowid, asset, chain, kind, address, denom, first_seen, metadata_json,
                configured, configured_metadata_json, observed_chain, observed_position
             FROM assets WHERE rowid > ?1 ORDER BY rowid LIMIT ?2",
        )?;
        let mut rows = statement
            .query_map(params![lower, fetch], Self::asset_document)?
            .collect::<Result<Vec<_>, _>>()?;
        let more = rows.len() > limit;
        rows.truncate(limit);
        let next_cursor = if more {
            rows.last().map(|(id, _)| id.to_string())
        } else {
            None
        };
        Ok(Page {
            items: rows.into_iter().map(|(_, value)| value).collect(),
            next_cursor,
        })
    }

    /// One asset with its transfer count.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] on `SQLite` failure.
    pub fn asset(&self, asset: &str) -> Result<Option<Value>, IndexError> {
        let connection = self.lock()?;
        let found = connection
            .query_row(
                "SELECT rowid, asset, chain, kind, address, denom, first_seen, metadata_json,
                    configured, configured_metadata_json, observed_chain, observed_position
                 FROM assets WHERE asset = ?1",
                params![asset],
                Self::asset_document,
            )
            .optional()?;
        let Some((_, mut document)) = found else {
            return Ok(None);
        };
        let count: i64 = connection.query_row(
            "SELECT COUNT(*) FROM transfers WHERE asset = ?1",
            params![asset],
            |row| row.get(0),
        )?;
        if let Some(object) = document.as_object_mut() {
            object.insert("transfer_legs".to_owned(), Value::String(count.to_string()));
        }
        Ok(Some(document))
    }

    /// Marks a source session as awaiting reconciliation.
    ///
    /// # Errors
    /// Returns `IndexError::Store` for database or mutex failures.
    pub fn start_source(&self, chain: &str) -> Result<(), IndexError> {
        self.lock()?.execute(
            "INSERT INTO source_sessions(chain, reconciled) VALUES (?1, 0)
             ON CONFLICT(chain) DO UPDATE SET reconciled = 0",
            params![chain],
        )?;
        Ok(())
    }

    /// Persists a source's observed head and observation time.
    ///
    /// # Errors
    /// Returns `IndexError::Store` for database or mutex failures, or a head
    /// outside the signed storage range.
    pub fn record_source_head(&self, chain: &str, head: Option<u64>) -> Result<(), IndexError> {
        self.lock()?.execute(
            "INSERT INTO source_observations(chain, source_head, source_head_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(chain) DO UPDATE SET source_head = excluded.source_head, source_head_at = excluded.source_head_at",
            params![chain, head.map(signed).transpose()?, now()],
        )?;
        Ok(())
    }

    /// Records a successful head observation of `chain`'s source together with
    /// the indexed cursor position at that moment, clearing the failure streak.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] on `SQLite` failure.
    pub fn record_source_success(
        &self,
        chain: &str,
        source_head: Option<u64>,
        indexed_position: Option<u64>,
    ) -> Result<(), IndexError> {
        self.record_observation_success(chain, source_head, indexed_position, None)
    }

    /// Records a successful consensus observation and its declared transaction index state.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] on `SQLite` failure.
    pub fn record_comet_success(
        &self,
        source_head: u64,
        indexed_position: Option<u64>,
        tx_index_disabled: bool,
    ) -> Result<(), IndexError> {
        self.record_observation_success(
            "comet",
            Some(source_head),
            indexed_position,
            Some(tx_index_disabled),
        )
    }

    fn record_observation_success(
        &self,
        chain: &str,
        source_head: Option<u64>,
        indexed_position: Option<u64>,
        tx_index_disabled: Option<bool>,
    ) -> Result<(), IndexError> {
        let mut connection = self.lock()?;
        let connection = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let observed_at: i64 = connection.query_row(
            "SELECT source_head_at FROM source_observations WHERE chain = ?1",
            params![chain],
            |row| row.get(0),
        )?;
        connection.execute(
            "INSERT INTO source_observations(chain, source_head, indexed_position, last_success_at, consecutive_failures)
             VALUES (?1, ?2, ?3, ?4, 0)
             ON CONFLICT(chain) DO UPDATE SET source_head = excluded.source_head,
                 indexed_position = excluded.indexed_position,
                 last_success_at = excluded.last_success_at,
                 consecutive_failures = 0",
            params![chain, source_head.map(signed).transpose()?, indexed_position.map(signed).transpose()?, observed_at],
        )?;
        if let Some(disabled) = tx_index_disabled {
            connection.execute(
                "UPDATE source_observations SET tx_index_disabled = ?2,
                     last_error = NULL, last_error_at = NULL WHERE chain = ?1",
                params![chain, disabled],
            )?;
        }
        connection.execute(
            "UPDATE source_sessions SET reconciled = 1 WHERE chain = ?1",
            params![chain],
        )?;
        connection.commit()?;
        Ok(())
    }

    /// Records a failed observation of `chain`'s source, keeping the last
    /// successful observation and extending the failure streak.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] on `SQLite` failure.
    pub fn record_source_failure(&self, chain: &str, error: &str) -> Result<(), IndexError> {
        let connection = self.lock()?;
        connection.execute(
            "INSERT INTO source_observations(chain, last_error, last_error_at, consecutive_failures)
             VALUES (?1, ?2, ?3, 1)
             ON CONFLICT(chain) DO UPDATE SET last_error = excluded.last_error,
                 last_error_at = excluded.last_error_at,
                 consecutive_failures = consecutive_failures + 1",
            params![chain, error, now()],
        )?;
        Ok(())
    }

    /// The durable observation state of `chain`'s source, when any was recorded.
    /// Timestamps are Unix seconds; a caller compares `last_success_at` with its
    /// own start time to tell a fresh observation from one persisted before a
    /// restart.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] on `SQLite` failure.
    pub fn source_observation(&self, chain: &str) -> Result<Option<SourceObservation>, IndexError> {
        let connection = self.lock()?;
        let row = connection
            .query_row(
                "SELECT source_head, indexed_position, last_success_at, last_error, last_error_at, consecutive_failures,
                        COALESCE((SELECT reconciled FROM source_sessions WHERE chain = ?1), 0), tx_index_disabled
                 FROM source_observations WHERE chain = ?1",
                params![chain],
                |row| {
                    Ok((
                        row.get::<_, Option<i64>>(0)?,
                        row.get::<_, Option<i64>>(1)?,
                        row.get::<_, Option<i64>>(2)?,
                        row.get::<_, Option<String>>(3)?,
                        row.get::<_, Option<i64>>(4)?,
                        row.get::<_, i64>(5)?,
                        row.get::<_, bool>(6)?,
                        row.get::<_, bool>(7)?,
                    ))
                },
            )
            .optional()?;
        row.map(
            |(head, indexed, success, error, error_at, failures, reconciled, tx_index_disabled)| {
                Ok(SourceObservation {
                    reconciled,
                    tx_index_disabled,
                    source_head: head.map(unsigned).transpose()?,
                    indexed_position: indexed.map(unsigned).transpose()?,
                    last_success_at: success.map(unsigned).transpose()?,
                    last_error: error,
                    last_error_at: error_at.map(unsigned).transpose()?,
                    consecutive_failures: unsigned(failures)?,
                })
            },
        )
        .transpose()
    }

    /// A cheap liveness probe of the database.
    ///
    /// # Errors
    /// Returns [`IndexError::Store`] when `SQLite` cannot answer.
    pub fn ping(&self) -> Result<(), IndexError> {
        let connection = self.lock()?;
        connection.query_row("SELECT 1", [], |_| Ok(()))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn unit(position: u64, hash: &str, parent: &str, rows: usize) -> Unit {
        Unit {
            chain: "test".to_owned(),
            position,
            hash: hash.to_owned(),
            parent: parent.to_owned(),
            link: hash.to_owned(),
            boundary: position,
            transfers: (0..rows)
                .map(|ordinal| TransferRow {
                    height_or_seq: position,
                    tx_index: 0,
                    kind: if ordinal % 2 == 0 { "a" } else { "b" }.to_owned(),
                    direction: "in",
                    account: "alice".to_owned(),
                    counterparty: Some("bob".to_owned()),
                    asset: "coin".to_owned(),
                    amount: (ordinal + 1).to_string(),
                    tx_id: format!("{hash}-tx"),
                    ordinal: ordinal as u64 + 1,
                    decoded: json!({}),
                })
                .collect(),
            ..Unit::default()
        }
    }

    #[test]
    fn transfers_refuse_a_row_whose_amount_does_not_decode() {
        let store = Store::open_in_memory().unwrap_or_else(|error| panic!("{error}"));
        let untouched = Store::open_in_memory().unwrap_or_else(|error| panic!("{error}"));
        for store in [&store, &untouched] {
            store
                .commit(&unit(1, "h1", "h0", 1), 10)
                .unwrap_or_else(|error| panic!("{error}"));
        }
        let changed = store
            .connection
            .lock()
            .unwrap_or_else(|error| panic!("{error}"))
            .execute(
                "UPDATE transfers SET amount = X'00' WHERE chain = 'test'",
                [],
            )
            .unwrap_or_else(|error| panic!("{error}"));
        assert_eq!(changed, 1);
        assert!(matches!(store.transfers("test"), Err(IndexError::Store(_))));
        assert!(matches!(
            store.history("alice", None, 10, None),
            Err(IndexError::Store(_))
        ));
        let rows = untouched
            .transfers("test")
            .unwrap_or_else(|error| panic!("{error}"));
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["amount"], "1");
    }

    #[test]
    fn history_pages_oldest_first_after_a_position_cursor_with_kind_filter() {
        let store = Store::open_in_memory().unwrap_or_else(|error| panic!("{error}"));
        store
            .commit(&unit(1, "h1", "h0", 3), 10)
            .unwrap_or_else(|error| panic!("{error}"));
        store
            .commit(&unit(2, "h2", "h1", 2), 10)
            .unwrap_or_else(|error| panic!("{error}"));
        let first = store
            .history("alice", None, 2, None)
            .unwrap_or_else(|error| panic!("{error}"));
        assert_eq!(first.items.len(), 2);
        assert_eq!(first.items[0]["height_or_seq"], "1");
        assert_eq!(first.items[0]["amount"], "1");
        let next = first
            .next_cursor
            .clone()
            .unwrap_or_else(|| panic!("no next cursor"));
        assert_eq!(next, "00000000000000010000000000000001");
        let cursor = Position::parse(&next).unwrap_or_else(|| panic!("bad cursor {next}"));
        let second = store
            .history("alice", Some(cursor), 2, None)
            .unwrap_or_else(|error| panic!("{error}"));
        assert_eq!(second.items.len(), 2);
        assert_eq!(second.items[0]["height_or_seq"], "1");
        assert_eq!(second.items[0]["amount"], "3");
        assert_eq!(second.items[1]["height_or_seq"], "2");
        let last = second.next_cursor.unwrap_or_default();
        let last_cursor = Position::parse(&last).unwrap_or_else(|| panic!("bad cursor {last}"));
        let third = store
            .history("alice", Some(last_cursor), 2, None)
            .unwrap_or_else(|error| panic!("{error}"));
        assert_eq!(third.items.len(), 1);
        assert_eq!(third.items[0]["amount"], "2");
        assert_eq!(third.next_cursor, None);
        let only_b = store
            .history("alice", None, 10, Some("b"))
            .unwrap_or_else(|error| panic!("{error}"));
        assert_eq!(only_b.items.len(), 2);
        assert!(only_b.items.iter().all(|item| item["kind"] == "b"));
        assert!(store.account_known("test", "alice").unwrap_or(false));
    }

    #[test]
    fn rollback_removes_rows_above_the_fork_and_refuses_final_history() {
        let store = Store::open_in_memory().unwrap_or_else(|error| panic!("{error}"));
        for position in 1..=5 {
            store
                .commit(
                    &unit(
                        position,
                        &format!("h{position}"),
                        &format!("h{}", position - 1),
                        1,
                    ),
                    2,
                )
                .unwrap_or_else(|error| panic!("{error}"));
        }
        let cursor = store
            .cursor("test")
            .unwrap_or_default()
            .unwrap_or_else(|| panic!("no cursor"));
        assert_eq!(cursor.position, 5);
        assert_eq!(cursor.finalized_position, Some(3));
        let history = store
            .history("alice", None, 10, None)
            .unwrap_or_else(|error| panic!("{error}"));
        let finals: Vec<bool> = history
            .items
            .iter()
            .map(|item| item["final"].as_bool().unwrap_or(false))
            .collect();
        assert_eq!(finals, vec![true, true, true, false, false]);
        assert!(matches!(
            store.rollback("test", Some(2)),
            Err(IndexError::ReorgBeyondFinality { .. })
        ));
        store
            .rollback("test", Some(3))
            .unwrap_or_else(|error| panic!("{error}"));
        let after = store
            .history("alice", None, 10, None)
            .unwrap_or_else(|error| panic!("{error}"));
        assert_eq!(after.items.len(), 3);
        let cursor = store
            .cursor("test")
            .unwrap_or_default()
            .unwrap_or_else(|| panic!("no cursor"));
        assert_eq!((cursor.position, cursor.hash.as_str()), (3, "h3"));
        assert!(store.link("test", 4).unwrap_or_default().is_none());
    }
}
