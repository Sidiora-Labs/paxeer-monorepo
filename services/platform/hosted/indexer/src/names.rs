use rusqlite::{params, Connection, OptionalExtension as _};
use serde_json::{json, Map, Value};

use crate::abi::{keccak, AbiRegistry, DecodedEvent, LoadedAbi};
use crate::codec::{be_decimal, hex0x, unhex_fixed};
use crate::store::NameEventRow;
use crate::IndexError;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NamesConfig {
    pub registry: [u8; 20],
    pub registrar: [u8; 20],
    pub controller: [u8; 20],
    pub resolver: [u8; 20],
    pub reverse: [u8; 20],
}

impl NamesConfig {
    /// Reads the optional names contract addresses from the process environment.
    ///
    /// # Errors
    /// Returns a configuration error when any names address is set but another is
    /// missing, or an address is not exactly 20 bytes of hexadecimal.
    pub fn from_env() -> Result<Option<Self>, IndexError> {
        Self::from_lookup(&|key| std::env::var(key).ok())
    }

    /// Reads the optional names contract addresses using `lookup`.
    ///
    /// # Errors
    /// Returns a configuration error for a partially configured set of addresses
    /// or an address that is not exactly 20 bytes of hexadecimal.
    pub fn from_lookup(
        lookup: &impl Fn(&str) -> Option<String>,
    ) -> Result<Option<Self>, IndexError> {
        let unified = lookup("LAYERX_INDEXER_NAMES_ADDRESS");
        let keys = ["REGISTRY", "REGISTRAR", "CONTROLLER", "RESOLVER", "REVERSE"];
        let values = keys.map(|key| lookup(&format!("LAYERX_INDEXER_NAMES_{key}")));
        if unified.is_none() && values.iter().all(Option::is_none) {
            return Ok(None);
        }
        if unified.is_some() && values.iter().any(Option::is_some) {
            return Err(IndexError::Config(
                "LAYERX_INDEXER_NAMES_ADDRESS cannot be combined with role-specific names addresses"
                    .to_owned(),
            ));
        }
        if let Some(value) = unified {
            let address = unhex_fixed(&value).map_err(|_| {
                IndexError::Config(
                    "LAYERX_INDEXER_NAMES_ADDRESS must be a 20-byte address".to_owned(),
                )
            })?;
            return Ok(Some(Self {
                registry: address,
                registrar: address,
                controller: address,
                resolver: address,
                reverse: address,
            }));
        }
        let mut addresses = [[0; 20]; 5];
        for (index, value) in values.iter().enumerate() {
            let key = format!("LAYERX_INDEXER_NAMES_{}", keys[index]);
            let value = value.as_deref().ok_or_else(|| {
                IndexError::Config(format!(
                    "{key} is required when names indexing is configured"
                ))
            })?;
            addresses[index] = unhex_fixed(value)
                .map_err(|_| IndexError::Config(format!("{key} must be a 20-byte address")))?;
        }
        Ok(Some(Self {
            registry: addresses[0],
            registrar: addresses[1],
            controller: addresses[2],
            resolver: addresses[3],
            reverse: addresses[4],
        }))
    }
}

/// Loads the embedded names event definitions at the configured addresses.
///
/// # Errors
/// Returns a configuration error for invalid embedded JSON, or a decode error
/// when the embedded event definitions are malformed.
pub fn names_abi(config: &NamesConfig) -> Result<Vec<LoadedAbi>, IndexError> {
    let document: Value = serde_json::from_str(include_str!("../abis/names.json"))
        .map_err(|error| IndexError::Config(format!("names ABI: {error}")))?;
    [
        ("names_registry", config.registry),
        ("names_registrar", config.registrar),
        ("names_controller", config.controller),
        ("names_resolver", config.resolver),
        ("names_resolver", config.reverse),
    ]
    .into_iter()
    .map(|(contract, address)| {
        Ok(LoadedAbi {
            contract: contract.to_owned(),
            address: Some(address),
            events: AbiRegistry::parse_events(contract, &document[contract])?,
        })
    })
    .collect()
}

#[must_use]
pub fn pax_node() -> [u8; 32] {
    child_node([0; 32], keccak(b"pax"))
}

#[must_use]
pub fn child_node(parent: [u8; 32], label: [u8; 32]) -> [u8; 32] {
    let mut bytes = [0; 64];
    bytes[..32].copy_from_slice(&parent);
    bytes[32..].copy_from_slice(&label);
    keccak(&bytes)
}

#[must_use]
pub fn reverse_node(address: &str) -> Option<[u8; 32]> {
    static PARENT: std::sync::OnceLock<[u8; 32]> = std::sync::OnceLock::new();
    let address = unhex_fixed::<20>(address).ok()?;
    let addr_reverse = *PARENT.get_or_init(|| {
        let reverse = child_node([0; 32], keccak(b"reverse"));
        child_node(reverse, keccak(b"addr"))
    });
    Some(child_node(
        addr_reverse,
        keccak(crate::codec::hex(&address).as_bytes()),
    ))
}

fn decimal_word(text: &str) -> Option<[u8; 32]> {
    if text.is_empty() {
        return None;
    }
    let mut word = [0_u8; 32];
    for digit in text.bytes() {
        if !digit.is_ascii_digit() {
            return None;
        }
        let mut carry = u16::from(digit - b'0');
        for byte in word.iter_mut().rev() {
            let next = u16::from(*byte) * 10 + carry;
            *byte = u8::try_from(next & 255).ok()?;
            carry = next >> 8;
        }
        if carry != 0 {
            return None;
        }
    }
    Some(word)
}

#[must_use]
pub fn decode(event: &DecodedEvent, sender: &str, timestamp: u64) -> Option<NameEventRow> {
    let text = |key: &str| event.arg(key)?.as_str();
    let bytes32 = |key: &str| unhex_fixed::<32>(text(key)?).ok();
    let mut changes = Map::new();
    let mut put = |field: &str, key: &str| -> Option<()> {
        changes.insert(field.to_owned(), Value::String(text(key)?.to_owned()));
        Some(())
    };
    let (node, action) = match (event.contract.as_str(), event.name.as_str()) {
        ("names_registry", "NewOwner") => {
            put("owner", "owner")?;
            (child_node(bytes32("node")?, bytes32("label")?), "transfer")
        }
        ("names_registry", "Transfer") => {
            put("owner", "owner")?;
            (bytes32("node")?, "transfer")
        }
        ("names_registry", "NewResolver") => {
            put("resolver", "resolver")?;
            (bytes32("node")?, "set_resolver")
        }
        ("names_registrar", "NameRegistered") => {
            put("owner", "owner")?;
            put("registrant", "owner")?;
            put("expires_at", "expires")?;
            put("token_id", "id")?;
            changes.insert("registered_at".to_owned(), json!(timestamp));
            (
                child_node(pax_node(), decimal_word(text("id")?)?),
                "register",
            )
        }
        ("names_registrar", "NameRenewed") => {
            put("expires_at", "expires")?;
            (child_node(pax_node(), decimal_word(text("id")?)?), "renew")
        }
        ("names_registrar", "Transfer") => {
            put("owner", "to")?;
            put("registrant", "to")?;
            put("token_id", "tokenId")?;
            (
                child_node(pax_node(), decimal_word(text("tokenId")?)?),
                "transfer",
            )
        }
        ("names_controller", "NameRegistered" | "NameRenewed") => {
            put("label", "label")?;
            put("expires_at", "expires")?;
            let label = bytes32("labelhash")?;
            changes.insert("name".to_owned(), json!(format!("{}.pax", text("label")?)));
            changes.insert("token_id".to_owned(), json!(be_decimal(&label)));
            let action = if event.name == "NameRegistered" {
                changes.insert("owner".to_owned(), json!(text("owner")?));
                changes.insert("registrant".to_owned(), json!(text("owner")?));
                changes.insert("registered_at".to_owned(), json!(timestamp));
                "register"
            } else {
                "renew"
            };
            (child_node(pax_node(), label), action)
        }
        ("names_resolver", "AddrChanged") => {
            put("resolved_address", "a")?;
            (bytes32("node")?, "set_addr")
        }
        ("names_resolver", "ContenthashChanged") => {
            put("contenthash", "hash")?;
            (bytes32("node")?, "set_contenthash")
        }
        ("names_resolver", "TextChanged") => (bytes32("node")?, "set_text"),
        ("names_resolver", "NameChanged") => {
            put("name", "name")?;
            // Forward confirmation is evaluated against current state at read time.
            (bytes32("node")?, "name_changed")
        }
        _ => return None,
    };
    Some(NameEventRow {
        height: 0,
        tx_hash: String::new(),
        log_index: 0,
        node: hex0x(&node),
        action: action.to_owned(),
        from_address: sender.to_owned(),
        timestamp,
        data: json!({"contract": event.contract, "event": event.name, "args": event.args, "changes": changes}),
    })
}

// Project in block/log order. NewOwner supplies a parent and a label hash,
// never the clear text of a sublabel.
const DESCENDANTS: &str = "WITH RECURSIVE descendants(node) AS (
 SELECT node FROM names WHERE parent=?1
 UNION ALL SELECT n.node FROM names n JOIN descendants d ON n.parent=d.node
)";

pub(crate) fn migrate(db: &mut rusqlite::Connection) -> Result<(), IndexError> {
    let tx = db.transaction()?;
    if tx.execute(
        "INSERT OR IGNORE INTO store_migrations VALUES ('names-lifetime-v1')",
        [],
    )? != 0
    {
        tx.execute_batch(
            "
            ALTER TABLE names ADD COLUMN parent TEXT;
            ALTER TABLE names ADD COLUMN record_name TEXT;
            ALTER TABLE names ADD COLUMN texts TEXT NOT NULL DEFAULT '{}';
            ALTER TABLE names ADD COLUMN registrar TEXT;
            ALTER TABLE names ADD COLUMN provider TEXT;
            ALTER TABLE names ADD COLUMN registration_tx TEXT;
            ALTER TABLE names ADD COLUMN first_height INTEGER;
            ALTER TABLE names ADD COLUMN first_log INTEGER;
            CREATE INDEX names_parent ON names(parent);
            CREATE INDEX names_reverse_target ON names(lower(name)) WHERE label IS NULL;
            CREATE INDEX name_events_order ON name_events(height, log_index);
            DROP VIEW IF EXISTS name_clock;
            CREATE VIEW name_clock AS SELECT COALESCE(
                (SELECT timestamp FROM name_blocks ORDER BY position DESC LIMIT 1),
                (SELECT timestamp FROM name_events ORDER BY height DESC, log_index DESC LIMIT 1), 0
            ) AS current_time_s;
        ",
        )?;
    }
    if tx.execute(
        "INSERT OR IGNORE INTO store_migrations VALUES ('names-lifetime-v2')",
        [],
    )? != 0
    {
        tx.execute_batch("ALTER TABLE names ADD COLUMN forward_target TEXT;")?;
    }
    // Older projections cleared records during temporary service ownership.
    if tx.execute(
        "INSERT OR IGNORE INTO store_migrations VALUES ('names-lifetime-v3')",
        [],
    )? != 0
    {
        replay(&tx)?;
    }
    tx.commit()?;
    Ok(())
}

pub(crate) fn replay(db: &Connection) -> Result<(), IndexError> {
    db.execute("DELETE FROM names", [])?;
    let mut statement = db.prepare("SELECT node,tx_hash,height,log_index,data,timestamp FROM name_events ORDER BY height,log_index")?;
    let mut rows = statement.query([])?;
    while let Some(row) = rows.next()? {
        let data = serde_json::from_str(&row.get::<_, String>(4)?)
            .map_err(|e| IndexError::Store(e.to_string()))?;
        project(
            db,
            &row.get::<_, String>(0)?,
            &row.get::<_, String>(1)?,
            row.get(2)?,
            row.get(3)?,
            row.get(5)?,
            &data,
        )?;
    }
    Ok(())
}

fn clear(db: &Connection, node: &str) -> Result<(), IndexError> {
    db.execute(
        &format!("{DESCENDANTS} DELETE FROM names WHERE node IN descendants"),
        [node],
    )?;
    // Other nodes can still point here. Confirm their address at read time.
    db.execute(
        "UPDATE names SET record_name=NULL, forward_target=NULL, texts='{}', resolved_address=NULL,
        contenthash=NULL, provider=NULL, name=CASE WHEN label IS NOT NULL THEN name END
        WHERE node=?1",
        [node],
    )?;
    Ok(())
}

fn handover_recipient(
    db: &Connection,
    node: &str,
    height: i64,
    tx: &str,
    log: i64,
    emitter: &str,
) -> rusqlite::Result<Option<String>> {
    // Apply the ownership change at the start of the call, before its writes.
    // Stop at the first recipient. A later transfer in the same transaction
    // starts another change, even if it returns the node to its original owner.
    db.query_row(
        "SELECT data->>'$.changes.owner' FROM name_events
         WHERE node=?1 AND height=?2 AND tx_hash=?3 AND log_index>?4
           AND data->>'$.emitter'=?5 AND data->>'$.changes.owner'<>?5
           AND data->>'$.event' IN ('NewOwner','Transfer')
         ORDER BY log_index LIMIT 1",
        params![node, height, tx, log, emitter],
        |row| row.get::<_, String>(0),
    )
    .optional()
}

pub(crate) fn project(
    db: &Connection,
    node: &str,
    tx: &str,
    height: i64,
    log: i64,
    timestamp: i64,
    data: &Value,
) -> Result<(), IndexError> {
    let changes = &data["changes"];
    let field = |key: &str| changes[key].as_str();
    let emitter = data["emitter"].as_str();
    let event = data["event"].as_str().unwrap_or_default();
    let registrar = data["contract"] == "names_registrar";
    let recipient = match emitter {
        Some(service) if field("owner") == Some(service) => {
            handover_recipient(db, node, height, tx, log, service)?
        }
        _ => None,
    };
    let owner = recipient.as_deref().or_else(|| field("owner"));
    db.execute(
        "INSERT OR IGNORE INTO names(node,first_height,first_log) VALUES (?1,?2,?3)",
        params![node, height, log],
    )?;
    match event {
        "NameRegistered" => {
            // The registrar opens the lifetime. The controller finishes it
            // after the resolver calls, so it must not reset those writes.
            let finishing = !registrar
                && db.query_row(
                    "SELECT registration_tx IS ?2 FROM names WHERE node=?1",
                    params![node, tx],
                    |r| r.get::<_, bool>(0),
                )?;
            if !finishing {
                clear(db, node)?;
                db.execute(
                    "UPDATE names SET first_height=?2,first_log=?3,registration_tx=?4,
                 resolver=NULL, registrar=?5 WHERE node=?1",
                    params![node, height, log, tx, emitter.filter(|_| registrar)],
                )?;
            }
            db.execute(
                "UPDATE names SET owner=?2,registrant=?2,token_id=?3,registered_at=?4,
              expires_at=?5,label=coalesce(?6,label),name=coalesce(?7,name) WHERE node=?1",
                params![
                    node,
                    owner,
                    field("token_id"),
                    changes["registered_at"].as_i64(),
                    field("expires_at"),
                    field("label"),
                    field("name")
                ],
            )?;
        }
        "NameRenewed" => {
            db.execute(&format!("{DESCENDANTS} UPDATE names SET expires_at=?2 WHERE node=?1 OR node IN descendants"),params![node,field("expires_at")])?;
        }
        "Transfer" | "NewOwner" => {
            let registrant = field("registrant").and(owner);
            let reset = db.query_row(
                "SELECT (owner IS NOT ?2 AND (owner IS NOT NULL OR ?3))
                     OR (?4 IS NOT NULL AND registrant IS NOT NULL AND registrant IS NOT ?4)
                 FROM names WHERE node=?1",
                params![node, owner, event == "NewOwner", registrant],
                |r| r.get::<_, bool>(0),
            )?;
            if reset {
                clear(db, node)?;
            }
            db.execute(
                "UPDATE names SET owner=?2,registrant=coalesce(?3,registrant) WHERE node=?1",
                params![node, owner, registrant],
            )?;
            // A released subnode has no lifetime of its own. Clearing logs
            // can still follow, but cannot make it visible again.
            if owner == Some(hex0x(&[0; 20]).as_str()) {
                db.execute(
                    "UPDATE names SET owner=NULL,label=NULL,name=NULL,registered_at=NULL,
                     expires_at=NULL WHERE node=?1 AND token_id IS NULL",
                    [node],
                )?;
            } else if event == "NewOwner" {
                let parent = data["args"]["node"].as_str();
                db.execute(
                    "UPDATE names SET parent=?2 WHERE node=?1",
                    params![node, parent],
                )?;
                // Hash-only labels are displayed in bracket notation until a
                // matching clear name is observed.
                db.execute("UPDATE names AS c SET label=?3,name=?3||'.'||p.name,expires_at=p.expires_at,
                    registered_at=?4,first_height=?5,first_log=?6 FROM names p WHERE c.node=?1 AND p.node=?2 AND c.label IS NULL AND p.label IS NOT NULL",
                    params![node,parent,format!("[{}]",data["args"]["label"].as_str().unwrap_or_default().trim_start_matches("0x")),timestamp,height,log])?;
            }
        }
        "NewResolver" => {
            db.execute(
                "UPDATE names SET resolver=?2 WHERE node=?1",
                params![node, field("resolver")],
            )?;
        }
        _ if data["contract"] == "names_resolver" => project_record(db, node, event, data)?,
        _ => {}
    }
    Ok(())
}

fn project_record(
    db: &Connection,
    node: &str,
    event: &str,
    data: &Value,
) -> Result<(), IndexError> {
    let emitter = data["emitter"].as_str();
    let field = |key: &str| data["changes"][key].as_str();
    db.execute(
        "UPDATE names SET provider=?2 WHERE node=?1",
        params![node, emitter],
    )?;
    match event {
        "AddrChanged" => {
            db.execute(
                "UPDATE names SET resolved_address=nullif(?2,?3) WHERE node=?1",
                params![node, field("resolved_address"), hex0x(&[0; 20])],
            )?;
        }
        "ContenthashChanged" => {
            db.execute(
                "UPDATE names SET contenthash=nullif(?2,'0x') WHERE node=?1",
                params![node, field("contenthash")],
            )?;
        }
        "NameChanged" => {
            let name = field("name").unwrap_or_default();
            let target = forward_node(name);
            db.execute(
                "UPDATE names SET record_name=nullif(?2,''),forward_target=?3,
                 name=CASE WHEN label IS NULL THEN nullif(?2,'') ELSE name END WHERE node=?1",
                params![node, name, target],
            )?;
            if let Some(target) = target {
                db.execute(
                    "UPDATE names SET name=lower(?2) WHERE node=?1 AND label LIKE '[%]'",
                    params![target, name],
                )?;
            }
        }
        "TextChanged" => {
            let mut texts: Map<String, Value> = serde_json::from_str(&db.query_row(
                "SELECT texts FROM names WHERE node=?1",
                [node],
                |r| r.get::<_, String>(0),
            )?)
            .map_err(|e| IndexError::Store(e.to_string()))?;
            if let Some(key) = data["args"]["key"].as_str() {
                let value = &data["args"]["value"];
                if value == "" {
                    texts.remove(key);
                } else {
                    texts.insert(key.to_owned(), value.clone());
                }
                db.execute(
                    "UPDATE names SET texts=?2 WHERE node=?1",
                    params![node, Value::Object(texts).to_string()],
                )?;
            }
        }
        _ => {}
    }
    Ok(())
}

pub(crate) fn forward_node(name: &str) -> Option<String> {
    let name = name.to_ascii_lowercase();
    let labels = name.strip_suffix(".pax")?;
    let mut node = pax_node();
    for label in labels.rsplit('.') {
        if label.is_empty() {
            return None;
        }
        node = child_node(node, keccak(label.as_bytes()));
    }
    Some(hex0x(&node))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_address_binds_every_role() {
        let config = NamesConfig::from_lookup(&|name| {
            (name == "LAYERX_INDEXER_NAMES_ADDRESS")
                .then(|| "0x0000000000000000000000000000000000001abc".to_owned())
        })
        .unwrap_or_else(|error| panic!("{error}"))
        .unwrap_or_else(|| panic!("names config"));
        assert_eq!(config.registry, config.registrar);
        assert_eq!(config.registry, config.controller);
        assert_eq!(config.registry, config.resolver);
        assert_eq!(config.registry, config.reverse);
        assert_eq!(config.registry[19], 0xbc);
    }

    #[test]
    fn one_address_rejects_role_overrides() {
        let result = NamesConfig::from_lookup(&|name| match name {
            "LAYERX_INDEXER_NAMES_ADDRESS" => {
                Some("0x0000000000000000000000000000000000001abc".to_owned())
            }
            "LAYERX_INDEXER_NAMES_REGISTRY" => {
                Some("0x0000000000000000000000000000000000001abd".to_owned())
            }
            _ => None,
        });
        assert!(
            matches!(result, Err(IndexError::Config(message)) if message.contains("cannot be combined"))
        );
    }
}
