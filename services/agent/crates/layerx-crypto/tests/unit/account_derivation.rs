use std::error::Error;

use ed25519_dalek::SigningKey;
use k256::ecdsa::SigningKey as EvmSigningKey;
use serde_json::Value;

use super::{
    checksum_address, derive_from_mnemonic, derive_from_wallet_signature, hexadecimal,
    normalize_wallet_signature, slip10_ed25519, DerivationError, KeyDerivationRequest,
    LAYERX_COIN_TYPE,
};

type Outcome = Result<(), Box<dyn Error>>;

const FIXTURE: &str =
    include_str!("../../../../../../sdk/platform/conformance/fixtures/account-derivation-v1.json");

fn bytes(text: &str) -> Result<Vec<u8>, Box<dyn Error>> {
    let text = text.strip_prefix("0x").unwrap_or(text);
    (0..text.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(&text[at..at + 2], 16).map_err(Into::into))
        .collect()
}

fn text<'a>(value: &'a Value, key: &str) -> Result<&'a str, Box<dyn Error>> {
    value[key]
        .as_str()
        .ok_or_else(|| format!("fixture omits {key}").into())
}

fn list<'a>(value: &'a Value, key: &str) -> Result<&'a Vec<Value>, Box<dyn Error>> {
    value[key]
        .as_array()
        .ok_or_else(|| format!("fixture omits {key}").into())
}

fn number(value: &Value, key: &str) -> Result<u64, Box<dyn Error>> {
    value[key]
        .as_u64()
        .ok_or_else(|| format!("fixture omits {key}").into())
}

#[test]
fn slip10_matches_the_official_ed25519_vectors() -> Outcome {
    let seed = bytes("000102030405060708090a0b0c0d0e0f")?;
    let cases: [(&[u32], &str, &str); 3] = [
        (
            &[],
            "2b4be7f19ee27bbf30c667b642d5f4aa69fd169872f8fc3059c08ebae2eb19e7",
            "a4b2856bfec510abab89753fac1ac0e1112364e7d250545963f135f2a33188ed",
        ),
        (
            &[0, 1],
            "b1d0bad404bf35da785a64ca1ac54b2617211d2777696fbffaf208f746ae84f2",
            "1932a5270f335bed617d5b935c80aedb1a35bd9fc1e31acafd5372c30f5c1187",
        ),
        (
            &[0, 1, 2, 2, 1_000_000_000],
            "8f94d394a8e8fd6b1bc2f3f49f5c47e385281d5c17e65324b0f62483e37e8793",
            "3c24da049451555d51a7014a37337aa4e12d41e485abccfa46b47dfb2af54b7a",
        ),
    ];
    for (path, private, public) in cases {
        let key = slip10_ed25519(&seed, path)?;
        assert_eq!(hexadecimal(&key[..]), private);
        assert_eq!(
            hexadecimal(&SigningKey::from_bytes(&key).verifying_key().to_bytes()),
            public
        );
    }
    Ok(())
}

#[test]
fn mnemonic_vectors_match_the_shared_fixture() -> Outcome {
    let fixture: Value = serde_json::from_str(FIXTURE)?;
    assert_eq!(
        number(&fixture, "layerx_coin_type")?,
        u64::from(LAYERX_COIN_TYPE)
    );
    let mut seen = 0;
    for vector in list(&fixture, "mnemonic_vectors")? {
        for account in list(vector, "accounts")? {
            let index = u32::try_from(number(account, "index")?)?;
            let derived = derive_from_mnemonic(
                text(vector, "mnemonic")?,
                text(vector, "passphrase")?,
                index,
            )?;
            // Fixtures use lowercase hex; SDK address text is canonically EIP-55 checksummed.
            let expected_address =
                <[u8; 20]>::try_from(bytes(text(account, "evm_address")?)?.as_slice())?;
            assert_eq!(derived.evm_address(), expected_address);
            assert_eq!(
                derived.evm_address_text(),
                checksum_address(&expected_address)
            );
            assert_eq!(
                hexadecimal(&derived.layerx_public_key()),
                text(account, "layerx_public_key")?
            );
            assert_eq!(derived.did(), text(account, "did")?);
            assert!(derived.evm_secret().is_some());
            seen += 1;
        }
    }
    assert_eq!(seen, 4);
    let first = derive_from_mnemonic(
        "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
        "",
        0,
    )?;
    assert_eq!(
        first.evm_address_text(),
        "0x9858EfFD232B4033E47d90003D41EC34EcaEda94"
    );
    Ok(())
}

#[test]
fn bad_phrases_and_indices_are_refused() {
    assert_eq!(
        derive_from_mnemonic("abandon abandon abandon", "", 0).err(),
        Some(DerivationError::InvalidMnemonic)
    );
    assert_eq!(
        derive_from_mnemonic(
            "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon",
            "",
            0
        )
        .err(),
        Some(DerivationError::InvalidMnemonic)
    );
    assert_eq!(
        derive_from_mnemonic(
            "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
            "",
            0x8000_0000
        )
        .err(),
        Some(DerivationError::IndexOutOfRange)
    );
    assert_eq!(
        KeyDerivationRequest::new(1 << 53, [0; 20], 0).err(),
        Some(DerivationError::InvalidChainId)
    );
    assert_eq!(
        KeyDerivationRequest::with_origin(1, [0; 20], 0, "https://Evil.example/\"").err(),
        Some(DerivationError::InvalidOrigin)
    );
}

#[test]
fn wallet_signature_vectors_match_the_shared_fixture() -> Outcome {
    let fixture: Value = serde_json::from_str(FIXTURE)?;
    let chain_id = number(&fixture, "chain_id")?;
    let wallet = &fixture["wallet_signature"];
    let address = <[u8; 20]>::try_from(bytes(text(wallet, "evm_address")?)?.as_slice())?;
    let signer = EvmSigningKey::from_slice(&bytes(text(wallet, "private_key")?)?)
        .map_err(|error| error.to_string())?;
    for vector in list(wallet, "vectors")? {
        let index = u32::try_from(number(vector, "index")?)?;
        let request = KeyDerivationRequest::new(chain_id, address, index)?;
        let document: Value = serde_json::from_str(&request.typed_data_json())?;
        assert_eq!(document, vector["typed_data"]);
        assert_eq!(
            hexadecimal(&request.signing_hash()),
            text(vector, "eip712_hash")?
        );
        let (signature, recovery) = signer
            .sign_prehash_recoverable(&request.signing_hash())
            .map_err(|error| error.to_string())?;
        let mut produced = signature.to_bytes().to_vec();
        produced.push(27 + recovery.to_byte());
        assert_eq!(hexadecimal(&produced), text(vector, "signature")?);

        let published = bytes(text(vector, "signature")?)?;
        let derived = derive_from_wallet_signature(&request, &published)?;
        assert_eq!(derived.did(), text(vector, "did")?);
        assert_eq!(derived.evm_address(), address);
        assert!(derived.evm_secret().is_none());
        for equivalent in list(vector, "equivalent_signatures")? {
            let equivalent = bytes(equivalent.as_str().ok_or("signature is not text")?)?;
            assert_ne!(equivalent, published);
            assert_eq!(normalize_wallet_signature(&equivalent)?.to_vec(), published);
            assert_eq!(
                derive_from_wallet_signature(&request, &equivalent)?.did(),
                derived.did()
            );
        }

        let mut other = address;
        other[19] ^= 1;
        let stranger = KeyDerivationRequest::new(chain_id, other, index)?;
        assert!(derive_from_wallet_signature(&stranger, &published).is_err());
        let elsewhere = KeyDerivationRequest::new(chain_id + 1, address, index)?;
        assert_eq!(
            derive_from_wallet_signature(&elsewhere, &published).err(),
            Some(DerivationError::SignerMismatch)
        );
        let mut bad_v = published.clone();
        bad_v[64] = 29;
        assert_eq!(
            derive_from_wallet_signature(&request, &bad_v).err(),
            Some(DerivationError::InvalidSignature)
        );
    }
    Ok(())
}

#[test]
fn debug_output_never_shows_a_private_key() -> Outcome {
    let derived = derive_from_mnemonic(
        "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
        "",
        0,
    )?;
    let shown = format!("{derived:?}");
    assert!(!shown.contains(&hexadecimal(derived.layerx_seed())));
    let secret = derived
        .evm_secret()
        .ok_or("mnemonic accounts hold the EVM key")?;
    assert!(!shown.contains(&hexadecimal(secret)));
    Ok(())
}
