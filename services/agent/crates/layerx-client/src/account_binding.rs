//! First-use binding of a derived account pair.
//!
//! Given the EVM account and `LayerX` identity one secret yields, this reads
//! what the `addr` precompile already holds for the EVM address and produces
//! the `bindLayerX` call that makes the network show one account. It is
//! idempotent when the pair is already bound and refuses, without ever
//! producing a transaction, when the address belongs to another identity.

use layerx_crypto::account_derivation::DerivedAccount;
use layerx_crypto::evm_transaction::{Eip1559Call, InvalidEvmKey};

use crate::paxeer_binding::{Binding, SignedBinding};

/// The `addr` precompile, `0x…1004`.
pub const ADDR_PRECOMPILE: [u8; 20] = [
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x10, 0x04,
];
/// `bindLayerX(bytes32,bytes)`.
pub const SELECTOR_BIND_LAYERX: [u8; 4] = [0xdd, 0x9a, 0xa6, 0x28];
/// `layerXBindNonce(address)`.
pub const SELECTOR_LAYERX_BIND_NONCE: [u8; 4] = [0xce, 0xdd, 0x9b, 0xa2];
/// `getUnifiedAccount(address)`, the binding read that never reverts.
pub const SELECTOR_GET_UNIFIED_ACCOUNT: [u8; 4] = [0x35, 0x7f, 0xee, 0xd6];

const WORD: usize = 32;

/// Why no binding could be planned.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum BindError {
    /// The EVM address is bound to another `LayerX` identity. Nothing is
    /// overwritten; the owner must `unbindLayerX` deliberately first.
    BoundToDifferentDid {
        /// The public key of the identity the chain holds.
        bound: [u8; 32],
    },
    /// A precompile answer did not have the declared layout.
    MalformedAnswer,
    /// The pair holds no EVM key, so an external wallet must send the call.
    EvmKeyUnavailable,
    /// The EVM key is not a usable scalar.
    InvalidEvmKey,
}

impl std::fmt::Display for BindError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(match self {
            Self::BoundToDifferentDid { .. } => "bound_to_different_did",
            Self::MalformedAnswer => "malformed_precompile_answer",
            Self::EvmKeyUnavailable => "evm_key_unavailable",
            Self::InvalidEvmKey => "invalid_evm_key",
        })
    }
}

impl std::error::Error for BindError {}

impl From<InvalidEvmKey> for BindError {
    fn from(_: InvalidEvmKey) -> Self {
        Self::InvalidEvmKey
    }
}

fn address_call(selector: [u8; 4], address: &[u8; 20]) -> Vec<u8> {
    let mut data = Vec::with_capacity(4 + WORD);
    data.extend_from_slice(&selector);
    data.extend_from_slice(&[0_u8; 12]);
    data.extend_from_slice(address);
    data
}

/// `eth_call` data reading the nonce the next bind signature must cover.
#[must_use]
pub fn bind_nonce_call(address: &[u8; 20]) -> Vec<u8> {
    address_call(SELECTOR_LAYERX_BIND_NONCE, address)
}

/// `eth_call` data reading the identity currently bound to `address`.
#[must_use]
pub fn bound_did_call(address: &[u8; 20]) -> Vec<u8> {
    address_call(SELECTOR_GET_UNIFIED_ACCOUNT, address)
}

/// Decodes the answer to [`bind_nonce_call`].
///
/// # Errors
///
/// Refuses an answer that is not one word holding a 64-bit value.
pub fn decode_bind_nonce(answer: &[u8]) -> Result<u64, BindError> {
    if answer.len() != WORD || answer[..24].iter().any(|byte| *byte != 0) {
        return Err(BindError::MalformedAnswer);
    }
    let mut nonce = [0_u8; 8];
    nonce.copy_from_slice(&answer[24..]);
    Ok(u64::from_be_bytes(nonce))
}

/// Decodes the answer to [`bound_did_call`]: the bound public key, or `None`
/// when the address has no binding.
///
/// # Errors
///
/// Refuses an answer shorter than the four head words of
/// `getUnifiedAccount`.
pub fn decode_bound_did(answer: &[u8]) -> Result<Option<[u8; 32]>, BindError> {
    if answer.len() < 4 * WORD || !answer.len().is_multiple_of(WORD) {
        return Err(BindError::MalformedAnswer);
    }
    let mut key = [0_u8; 32];
    key.copy_from_slice(&answer[2 * WORD..3 * WORD]);
    Ok((key != [0_u8; 32]).then_some(key))
}

/// The `bindLayerX` call of one derived pair.
#[derive(Clone, Debug)]
pub struct BindCall {
    signed: SignedBinding,
    data: Vec<u8>,
    to: [u8; 20],
}

impl BindCall {
    /// The contract to call: the `addr` precompile.
    #[must_use]
    pub const fn to(&self) -> [u8; 20] {
        self.to
    }

    /// The ABI-encoded `bindLayerX(didPublicKey, signature)` call data.
    #[must_use]
    pub fn data(&self) -> &[u8] {
        &self.data
    }

    /// The `LayerX` consent inside the call.
    #[must_use]
    pub const fn signed_binding(&self) -> &SignedBinding {
        &self.signed
    }
}

/// What first use has to do.
#[derive(Clone, Debug)]
pub enum BindPlan {
    /// The address is already bound to this identity; send nothing.
    AlreadyBound,
    /// Send this call from the EVM address.
    Bind(Box<BindCall>),
}

/// Plans the binding of `account` on chain `chain_id`, given the identity the
/// chain reports for its EVM address (`bound`) and its bind nonce.
///
/// # Errors
///
/// Returns [`BindError::BoundToDifferentDid`] when the address already
/// belongs to another identity.
pub fn plan_bind(
    account: &DerivedAccount,
    chain_id: u64,
    bound: Option<[u8; 32]>,
    nonce: u64,
) -> Result<BindPlan, BindError> {
    match bound {
        Some(key) if key == account.layerx_public_key() => return Ok(BindPlan::AlreadyBound),
        Some(key) => return Err(BindError::BoundToDifferentDid { bound: key }),
        None => {}
    }
    let signed = Binding::new(chain_id, account.evm_address(), nonce).sign(account.layerx_seed());
    let mut data = Vec::with_capacity(4 + 5 * WORD);
    data.extend_from_slice(&SELECTOR_BIND_LAYERX);
    data.extend_from_slice(&signed.public_key());
    let mut word = [0_u8; WORD];
    word[WORD - 1] = 0x40;
    data.extend_from_slice(&word);
    data.extend_from_slice(&word);
    data.extend_from_slice(&signed.signature());
    Ok(BindPlan::Bind(Box::new(BindCall {
        signed,
        data,
        to: ADDR_PRECOMPILE,
    })))
}

/// Fee and ordering fields of the transaction that carries a [`BindCall`].
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct BindFees {
    pub evm_nonce: u64,
    pub max_priority_fee_per_gas: u128,
    pub max_fee_per_gas: u128,
    pub gas_limit: u64,
}

/// Signs the bind call with the pair's own EVM key, so the transaction
/// carries both consents: the sender's and the `LayerX` identity's.
///
/// # Errors
///
/// Returns [`BindError::EvmKeyUnavailable`] for a pair derived from an
/// external wallet's signature, whose wallet must send the call instead.
pub fn sign_bind_transaction(
    account: &DerivedAccount,
    chain_id: u64,
    call: &BindCall,
    fees: BindFees,
) -> Result<Vec<u8>, BindError> {
    let secret = account.evm_secret().ok_or(BindError::EvmKeyUnavailable)?;
    Ok(Eip1559Call {
        chain_id,
        nonce: fees.evm_nonce,
        max_priority_fee_per_gas: fees.max_priority_fee_per_gas,
        max_fee_per_gas: fees.max_fee_per_gas,
        gas_limit: fees.gas_limit,
        to: call.to(),
        data: call.data().to_vec(),
    }
    .sign(secret)?)
}

#[cfg(test)]
#[path = "../tests/unit/account_binding.rs"]
mod tests;
