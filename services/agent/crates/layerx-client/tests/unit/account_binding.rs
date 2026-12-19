use std::error::Error;

use layerx_crypto::account_derivation::derive_from_mnemonic;
use serde_json::Value;

use super::{
    bind_nonce_call, bound_did_call, decode_bind_nonce, decode_bound_did, plan_bind,
    sign_bind_transaction, BindError, BindFees, BindPlan,
};

type Outcome = Result<(), Box<dyn Error>>;

const FIXTURE: &str =
    include_str!("../../../../../../sdk/platform/conformance/fixtures/account-derivation-v1.json");

fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    let mut text = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        let _ = write!(text, "{byte:02x}");
    }
    text
}

#[test]
fn bind_calls_and_transactions_match_the_shared_fixture() -> Outcome {
    let fixture: Value = serde_json::from_str(FIXTURE)?;
    let mut seen = 0;
    for vector in fixture["mnemonic_vectors"].as_array().ok_or("vectors")? {
        let mnemonic = vector["mnemonic"].as_str().ok_or("mnemonic")?;
        let passphrase = vector["passphrase"].as_str().ok_or("passphrase")?;
        for entry in vector["accounts"].as_array().ok_or("accounts")? {
            let index = u32::try_from(entry["index"].as_u64().ok_or("index")?)?;
            let bind = &entry["bind"];
            let chain_id = bind["chain_id"].as_u64().ok_or("chain")?;
            let nonce = bind["nonce"].as_u64().ok_or("nonce")?;
            let account = derive_from_mnemonic(mnemonic, passphrase, index)?;
            let BindPlan::Bind(call) = plan_bind(&account, chain_id, None, nonce)? else {
                return Err("an unbound address must produce a call".into());
            };
            assert_eq!(
                hex(call.data()),
                bind["calldata"].as_str().ok_or("calldata")?
            );
            assert_eq!(
                format!("0x{}", hex(&call.to())),
                bind["to"].as_str().ok_or("to")?
            );
            assert!(call.signed_binding().verify().is_ok());
            let transaction = &bind["transaction"];
            let fees = BindFees {
                evm_nonce: transaction["evm_nonce"].as_u64().ok_or("evm nonce")?,
                max_priority_fee_per_gas: transaction["max_priority_fee_per_gas"]
                    .as_str()
                    .ok_or("tip")?
                    .parse()?,
                max_fee_per_gas: transaction["max_fee_per_gas"]
                    .as_str()
                    .ok_or("fee")?
                    .parse()?,
                gas_limit: transaction["gas_limit"].as_u64().ok_or("gas")?,
            };
            assert_eq!(
                hex(&sign_bind_transaction(&account, chain_id, &call, fees)?),
                transaction["raw"].as_str().ok_or("raw")?
            );
            seen += 1;
        }
    }
    assert_eq!(seen, 4);
    Ok(())
}

#[test]
fn binding_is_idempotent_and_never_overwrites() -> Outcome {
    let phrase = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
    let account = derive_from_mnemonic(phrase, "", 0)?;
    let other = derive_from_mnemonic(phrase, "", 1)?;
    assert!(matches!(
        plan_bind(&account, 713_714, Some(account.layerx_public_key()), 1)?,
        BindPlan::AlreadyBound
    ));
    assert_eq!(
        plan_bind(&account, 713_714, Some(other.layerx_public_key()), 1).err(),
        Some(BindError::BoundToDifferentDid {
            bound: other.layerx_public_key()
        })
    );
    Ok(())
}

#[test]
fn precompile_reads_use_the_declared_layout() -> Outcome {
    let account = [0x11_u8; 20];
    assert_eq!(
        hex(&bind_nonce_call(&account)),
        format!("cedd9ba2{}{}", "00".repeat(12), "11".repeat(20))
    );
    assert_eq!(&bound_did_call(&account)[..4], &[0x35, 0x7f, 0xee, 0xd6]);
    let mut nonce = [0_u8; 32];
    nonce[31] = 7;
    assert_eq!(decode_bind_nonce(&nonce)?, 7);
    nonce[0] = 1;
    assert_eq!(
        decode_bind_nonce(&nonce).err(),
        Some(BindError::MalformedAnswer)
    );
    let mut answer = vec![0_u8; 5 * 32];
    assert_eq!(decode_bound_did(&answer)?, None);
    answer[2 * 32..3 * 32].copy_from_slice(&[0xaa; 32]);
    assert_eq!(decode_bound_did(&answer)?, Some([0xaa; 32]));
    assert_eq!(
        decode_bound_did(&answer[..64]).err(),
        Some(BindError::MalformedAnswer)
    );
    Ok(())
}
