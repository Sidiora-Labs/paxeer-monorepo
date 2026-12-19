// Generated from include/layerx/lxp_result.h and the Retryable column of
// spec/layerx-merge/contracts/address-table.md section (b) by build.rs. Do not edit.

protocol_result_codes! {
    Ok = 0, Terminal;
    Truncated = -1, Terminal;
    TrailingBytes = -2, Terminal;
    NonCanonical = -3, Terminal;
    UnsortedSequence = -4, Terminal;
    LengthLimit = -5, Terminal;
    InvalidTag = -6, Terminal;
    UnknownField = -7, Terminal;
    DuplicateEntry = -8, Terminal;
    WrongNetwork = -100, Terminal;
    VersionUnsupported = -101, Terminal;
    UnknownModule = -102, Terminal;
    ModuleDisabled = -103, Terminal;
    PayloadHashMismatch = -104, Terminal;
    MalformedEnvelope = -105, Terminal;
    UnknownActivity = -106, Terminal;
    MalformedSend = -107, Terminal;
    MalformedReceive = -108, Terminal;
    UnknownDid = -200, Terminal;
    BadSignature = -201, Terminal;
    AuthExpired = -202, Terminal;
    AuthRevoked = -203, Terminal;
    AuthScope = -204, Terminal;
    AuthAllowance = -205, Terminal;
    IdentityFrozen = -206, Retriable;
    UnauthorizedDebit = -207, Terminal;
    UnknownAccountNamespace = -208, Terminal;
    MalformedGrant = -209, Terminal;
    UnknownAuthorityKind = -210, Terminal;
    GrantExhausted = -211, Terminal;
    StaleRevocation = -212, Terminal;
    ContextMismatch = -213, Terminal;
    NoPayerGrant = -214, Terminal;
    GrantScopeViolation = -215, Terminal;
    PurposeMismatch = -216, Terminal;
    InvoiceAlreadySettled = -217, Terminal;
    GrantExpired = -218, Terminal;
    GrantRevoked = -219, Terminal;
    AuthThresholdUnmet = -220, Terminal;
    AuthDuplicateSigner = -221, Terminal;
    AuthNotMature = -222, Retriable;
    SequenceGap = -300, Terminal;
    SequenceReused = -301, Terminal;
    IdempotentReplay = -302, Terminal;
    Expired = -303, Terminal;
    NotYetValid = -304, Retriable;
    SequenceMismatch = -305, Terminal;
    ConditionUnmet = -306, Terminal;
    SequenceExhausted = -307, Terminal;
    InsufficientBalance = -400, Retriable;
    ZeroAmount = -401, Terminal;
    AssetMismatch = -402, Terminal;
    AssetPaused = -403, Retriable;
    AccountFrozen = -404, Retriable;
    Conservation = -405, Terminal;
    TooManyLegs = -406, Terminal;
    AccountNotEmpty = -407, Terminal;
    BalanceBypass = -408, Terminal;
    AccountIdMismatch = -409, Terminal;
    ClientSuppliedBalance = -410, Terminal;
    AssetAlreadyRegistered = -411, Terminal;
    InvalidAmount = -412, Terminal;
    DepositProofNotFinal = -413, Terminal;
    DepositAlreadyCredited = -414, Terminal;
    WithdrawalAlreadySettled = -415, Terminal;
    ChallengeWindowOpen = -416, Terminal;
    WithdrawalCancelled = -417, Terminal;
    WithdrawalAssetMismatch = -418, Terminal;
    Overflow = -500, Terminal;
    Underflow = -501, Terminal;
    DivZero = -502, Terminal;
    Precision = -503, Terminal;
    FeeLimit = -600, Terminal;
    GasExhausted = -601, Retriable;
    FeeUnpayable = -602, Retriable;
    EscrowState = -700, Terminal;
    BudgetPeriodCap = -701, Retriable;
    StreamUnderfunded = -702, Terminal;
    MarketHalted = -703, Retriable;
    OracleStale = -704, Retriable;
    MarginInsufficient = -705, Retriable;
    AgreementState = -706, Terminal;
    CaptureExceedsHold = -707, Terminal;
    UnauthorizedCapture = -708, Terminal;
    HoldExpired = -709, Terminal;
    UnauthorizedEscrowSpend = -710, Terminal;
    DisputeWindowClosed = -711, Terminal;
    HoldDisputed = -712, Terminal;
    BudgetAllowanceExceeded = -713, Terminal;
    InsufficientBudgetFunds = -714, Retriable;
    UnauthorizedDelegate = -715, Terminal;
    BudgetRevoked = -716, Terminal;
    NonMonotonicTime = -717, Terminal;
    AccrualOverflow = -718, Terminal;
    UnauthorizedMeter = -719, Terminal;
    MeterRegression = -720, Terminal;
    StreamClosed = -721, Terminal;
    ModuleMayNotWriteBalance = -722, Terminal;
    OfferUnavailable = -723, Terminal;
    TermsMismatch = -724, Terminal;
    InvalidAttestation = -725, Terminal;
    DeliverableMismatch = -726, Terminal;
    DeliveryDeadlinePassed = -727, Terminal;
    UnauthorizedDisputant = -728, Terminal;
    UnauthorizedOracle = -729, Terminal;
    OracleSequence = -730, Terminal;
    OracleBounds = -731, Terminal;
    OracleDeviation = -732, Terminal;
    MarketAlreadyExists = -733, Terminal;
    ParameterBounds = -734, Terminal;
    PausedScope = -735, Retriable;
    ProgramRefused = -736, Terminal;
    ArbiterRequired = -737, Terminal;
    UnauthorizedArbiter = -738, Terminal;
    EscrowLinkMismatch = -739, Terminal;
    ReplayBound = -740, Terminal;
    EngineFault = -741, Terminal;
    BatchGap = -800, Terminal;
    RootMismatch = -801, Terminal;
    TimestampRegression = -802, Terminal;
    AttestationThreshold = -803, Terminal;
    Equivocation = -805, Terminal;
    LogCorrupt = -900, Terminal;
    LogTruncated = -901, Terminal;
    SnapshotMismatch = -902, Terminal;
    ProjectionStale = -903, Retriable;
    Io = -904, Retriable;
    ArenaExhausted = -905, Terminal;
    SnapshotBlobsMissing = -906, Terminal;
    FatalInvariant = -1001, Terminal;
    FatalReplayDivergence = -1002, Terminal;
    FatalSupplyMismatch = -1003, Terminal;
}

mod generated_registry {
pub(super) const REGISTRY_RETRYABLE: &[(&str, &str, bool)] = &[
        ("LXP_TRUNCATED", "truncated", false),
        ("LXP_TRAILING_BYTES", "trailing bytes", false),
        ("LXP_NON_CANONICAL", "non canonical", false),
        ("LXP_UNSORTED_SEQUENCE", "unsorted sequence", false),
        ("LXP_LENGTH_LIMIT", "length limit", false),
        ("LXP_INVALID_TAG", "invalid tag", false),
        ("LXP_UNKNOWN_FIELD", "unknown field", false),
        ("LXP_DUPLICATE_ENTRY", "duplicate entry", false),
        ("LXP_WRONG_NETWORK", "wrong network", false),
        ("LXP_VERSION_UNSUPPORTED", "version unsupported", false),
        ("LXP_UNKNOWN_MODULE", "unknown module", false),
        ("LXP_MODULE_DISABLED", "module disabled", false),
        ("LXP_PAYLOAD_HASH_MISMATCH", "payload hash mismatch", false),
        ("LXP_MALFORMED_ENVELOPE", "malformed envelope", false),
        ("LXP_UNKNOWN_ACTIVITY", "unknown activity", false),
        ("LXP_MALFORMED_SEND", "malformed send", false),
        ("LXP_MALFORMED_RECEIVE", "malformed receive", false),
        ("LXP_UNKNOWN_DID", "unknown did", false),
        ("LXP_BAD_SIGNATURE", "bad signature", false),
        ("LXP_AUTH_EXPIRED", "auth expired", false),
        ("LXP_AUTH_REVOKED", "auth revoked", false),
        ("LXP_AUTH_SCOPE", "auth scope", false),
        ("LXP_AUTH_ALLOWANCE", "auth allowance", false),
        ("LXP_IDENTITY_FROZEN", "identity frozen", true),
        ("LXP_UNAUTHORIZED_DEBIT", "unauthorized debit", false),
        ("LXP_UNKNOWN_ACCOUNT_NAMESPACE", "unknown account namespace", false),
        ("LXP_MALFORMED_GRANT", "malformed grant", false),
        ("LXP_UNKNOWN_AUTHORITY_KIND", "unknown authority kind", false),
        ("LXP_GRANT_EXHAUSTED", "grant exhausted", false),
        ("LXP_STALE_REVOCATION", "stale revocation", false),
        ("LXP_CONTEXT_MISMATCH", "context mismatch", false),
        ("LXP_NO_PAYER_GRANT", "no payer grant", false),
        ("LXP_GRANT_SCOPE_VIOLATION", "grant scope violation", false),
        ("LXP_PURPOSE_MISMATCH", "purpose mismatch", false),
        ("LXP_INVOICE_ALREADY_SETTLED", "invoice already settled", false),
        ("LXP_GRANT_EXPIRED", "grant expired", false),
        ("LXP_GRANT_REVOKED", "grant revoked", false),
        ("LXP_AUTH_THRESHOLD_UNMET", "auth threshold unmet", false),
        ("LXP_AUTH_DUPLICATE_SIGNER", "auth duplicate signer", false),
        ("LXP_AUTH_NOT_MATURE", "auth not mature", true),
        ("LXP_SEQUENCE_GAP", "sequence gap", false),
        ("LXP_SEQUENCE_REUSED", "sequence reused", false),
        ("LXP_IDEMPOTENT_REPLAY", "idempotent replay", false),
        ("LXP_EXPIRED", "expired", false),
        ("LXP_NOT_YET_VALID", "not yet valid", true),
        ("LXP_SEQUENCE_MISMATCH", "sequence mismatch", false),
        ("LXP_CONDITION_UNMET", "condition unmet", false),
        ("LXP_SEQUENCE_EXHAUSTED", "sequence exhausted", false),
        ("LXP_INSUFFICIENT_BALANCE", "insufficient balance", true),
        ("LXP_ZERO_AMOUNT", "zero amount", false),
        ("LXP_ASSET_MISMATCH", "asset mismatch", false),
        ("LXP_ASSET_PAUSED", "asset paused", true),
        ("LXP_ACCOUNT_FROZEN", "account frozen", true),
        ("LXP_CONSERVATION", "conservation", false),
        ("LXP_TOO_MANY_LEGS", "too many legs", false),
        ("LXP_ACCOUNT_NOT_EMPTY", "account not empty", false),
        ("LXP_BALANCE_BYPASS", "balance bypass", false),
        ("LXP_ACCOUNT_ID_MISMATCH", "account id mismatch", false),
        ("LXP_CLIENT_SUPPLIED_BALANCE", "client supplied balance", false),
        ("LXP_ASSET_ALREADY_REGISTERED", "asset already registered", false),
        ("LXP_INVALID_AMOUNT", "invalid amount", false),
        ("LXP_DEPOSIT_PROOF_NOT_FINAL", "deposit proof not final", false),
        ("LXP_DEPOSIT_ALREADY_CREDITED", "deposit already credited", false),
        ("LXP_WITHDRAWAL_ALREADY_SETTLED", "withdrawal already settled", false),
        ("LXP_CHALLENGE_WINDOW_OPEN", "challenge window open", false),
        ("LXP_WITHDRAWAL_CANCELLED", "withdrawal cancelled", false),
        ("LXP_WITHDRAWAL_ASSET_MISMATCH", "withdrawal asset mismatch", false),
        ("LXP_OVERFLOW", "overflow", false),
        ("LXP_UNDERFLOW", "underflow", false),
        ("LXP_DIV_ZERO", "div zero", false),
        ("LXP_PRECISION", "precision", false),
        ("LXP_FEE_LIMIT", "fee limit", false),
        ("LXP_GAS_EXHAUSTED", "gas exhausted", true),
        ("LXP_FEE_UNPAYABLE", "fee unpayable", true),
        ("LXP_ESCROW_STATE", "escrow state", false),
        ("LXP_BUDGET_PERIOD_CAP", "budget period cap", true),
        ("LXP_STREAM_UNDERFUNDED", "stream underfunded", false),
        ("LXP_MARKET_HALTED", "market halted", true),
        ("LXP_ORACLE_STALE", "oracle stale", true),
        ("LXP_MARGIN_INSUFFICIENT", "margin insufficient", true),
        ("LXP_AGREEMENT_STATE", "agreement state", false),
        ("LXP_CAPTURE_EXCEEDS_HOLD", "capture exceeds hold", false),
        ("LXP_UNAUTHORIZED_CAPTURE", "unauthorized capture", false),
        ("LXP_HOLD_EXPIRED", "hold expired", false),
        ("LXP_UNAUTHORIZED_ESCROW_SPEND", "unauthorized escrow spend", false),
        ("LXP_DISPUTE_WINDOW_CLOSED", "dispute window closed", false),
        ("LXP_HOLD_DISPUTED", "hold disputed", false),
        ("LXP_BUDGET_ALLOWANCE_EXCEEDED", "budget allowance exceeded", false),
        ("LXP_INSUFFICIENT_BUDGET_FUNDS", "insufficient budget funds", true),
        ("LXP_UNAUTHORIZED_DELEGATE", "unauthorized delegate", false),
        ("LXP_BUDGET_REVOKED", "budget revoked", false),
        ("LXP_NON_MONOTONIC_TIME", "non monotonic time", false),
        ("LXP_ACCRUAL_OVERFLOW", "accrual overflow", false),
        ("LXP_UNAUTHORIZED_METER", "unauthorized meter", false),
        ("LXP_METER_REGRESSION", "meter regression", false),
        ("LXP_STREAM_CLOSED", "stream closed", false),
        ("LXP_MODULE_MAY_NOT_WRITE_BALANCE", "module may not write balance", false),
        ("LXP_OFFER_UNAVAILABLE", "offer unavailable", false),
        ("LXP_TERMS_MISMATCH", "terms mismatch", false),
        ("LXP_INVALID_ATTESTATION", "invalid attestation", false),
        ("LXP_DELIVERABLE_MISMATCH", "deliverable mismatch", false),
        ("LXP_DELIVERY_DEADLINE_PASSED", "delivery deadline passed", false),
        ("LXP_UNAUTHORIZED_DISPUTANT", "unauthorized disputant", false),
        ("LXP_UNAUTHORIZED_ORACLE", "unauthorized oracle", false),
        ("LXP_ORACLE_SEQUENCE", "oracle sequence", false),
        ("LXP_ORACLE_BOUNDS", "oracle bounds", false),
        ("LXP_ORACLE_DEVIATION", "oracle deviation", false),
        ("LXP_MARKET_ALREADY_EXISTS", "market already exists", false),
        ("LXP_PARAMETER_BOUNDS", "parameter bounds", false),
        ("LXP_PAUSED_SCOPE", "paused scope", true),
        ("LXP_PROGRAM_REFUSED", "program refused", false),
        ("LXP_ARBITER_REQUIRED", "arbiter required", false),
        ("LXP_UNAUTHORIZED_ARBITER", "unauthorized arbiter", false),
        ("LXP_ESCROW_LINK_MISMATCH", "escrow link mismatch", false),
        ("LXP_REPLAY_BOUND", "replay bound", false),
        ("LXP_ENGINE_FAULT", "engine fault", false),
        ("LXP_PAY_UNBOUND_CALLER", "unbound caller", false),
        ("LXP_PAY_KERNEL_GATE_MISMATCH", "kernel gate mismatch", false),
        ("LXP_BATCH_GAP", "batch gap", false),
        ("LXP_ROOT_MISMATCH", "root mismatch", false),
        ("LXP_TIMESTAMP_REGRESSION", "timestamp regression", false),
        ("LXP_ATTESTATION_THRESHOLD", "attestation threshold", false),
        ("LXP_DA_MISSING", "da missing", false),
        ("LXP_EQUIVOCATION", "equivocation", false),
        ("LXP_LOG_CORRUPT", "log corrupt", false),
        ("LXP_LOG_TRUNCATED", "log truncated", false),
        ("LXP_SNAPSHOT_MISMATCH", "snapshot mismatch", false),
        ("LXP_PROJECTION_STALE", "projection stale", true),
        ("LXP_IO", "io", true),
        ("LXP_ARENA_EXHAUSTED", "arena exhausted", false),
        ("LXP_SNAPSHOT_BLOBS_MISSING", "snapshot blobs missing", false),
        ("LXP_FATAL_INVARIANT", "fatal invariant", false),
        ("LXP_FATAL_REPLAY_DIVERGENCE", "fatal replay divergence", false),
        ("LXP_FATAL_SUPPLY_MISMATCH", "fatal supply mismatch", false),
        ("LXP_UNKNOWN", "unknown", false),
        ("LXP_XWEB_UNAUTHORIZED", "unauthorized", false),
        ("LXP_XWEB_INVALID_GENESIS", "invalid genesis", false),
        ("LXP_XWEB_INVALID_PARAMS", "invalid params", false),
        ("LXP_XWEB_INVALID_ATTESTORS", "invalid attestor set", false),
        ("LXP_XWEB_INVALID_THRESHOLD", "threshold is not a majority of the attestor set", false),
        ("LXP_XWEB_PAUSED", "xweb paused", true),
        ("LXP_XWEB_UNKNOWN_KIND", "unknown request kind", false),
        ("LXP_XWEB_PAYLOAD_SIZE", "payload empty or over the payload cap", false),
        ("LXP_XWEB_CALLBACK_GAS", "callback gas zero or over the callback cap", false),
        ("LXP_XWEB_WRONG_FEE", "paid amount is not the current fee", false),
        ("LXP_XWEB_UNKNOWN_REQUEST", "request not found", false),
        ("LXP_XWEB_ALREADY_FULFILLED", "request already fulfilled", false),
        ("LXP_XWEB_REFUNDED", "request already refunded", false),
        ("LXP_XWEB_RESPONSE_TOO_LARGE", "response over the stored response bound", false),
        ("LXP_XWEB_INVALID_LENGTH", "full length shorter than the response", false),
        ("LXP_XWEB_BAD_SIGNATURE", "invalid attestor signature", false),
        ("LXP_XWEB_BELOW_THRESHOLD", "attestor signatures below threshold", false),
        ("LXP_XWEB_NOT_EXPIRED", "request not yet past its timeout", true),
        ("LXP_XWEB_UNKNOWN_ATTESTOR", "attestor not registered", false),
        ("LXP_XWEB_CALLBACK_RECORDED", "callback outcome already recorded", false),
        ("LXP_XWEB_INVALID_REQUEST", "invalid request", false),
        ("LXP_XWEB_INVALID_API", "invalid api payload", false),
        ("LXP_XWEB_INVALID_ENVELOPE", "invalid credential envelope", false),
        ("LXP_XWEB_INVALID_LEVEL", "invalid attestation level", false),
        ("LXP_XWEB_INVALID_PAYLOAD", "invalid storage receipt payload", false),
        ("LXP_XWEB_DELEGATECALL", "cannot delegatecall xweb", false),
        ("LXP_XWEB_STATICCALL", "cannot call xweb <method> from staticcall", false),
        ("LXP_XWEB_KEEPER_MISSING", "xweb: the xweb keeper is not wired into this application", false),
        ("LXP_XWEB_FULFIL_EVM_ONLY", "xweb: fulfil runs only through the EVM, which meters its callback", false),
        ("LXP_XWEB_CALLBACK_BUDGET", "xweb: fulfil of request <id> needs <n> gas for its callback and its record, <m> left", false),
        ("LXP_BANK_INSUFFICIENT_FUNDS", "insufficient funds", true),
        ("LXP_BANK_STATICCALL", "cannot call <method> from staticcall", false),
        ("LXP_BANK_DELEGATECALL", "cannot delegatecall <method>", false),
        ("LXP_BANK_ZERO_VALUE", "set `value` field to non-zero to send", false),
        ("LXP_BRIDGE_UNAUTHORIZED", "unauthorized", false),
        ("LXP_BRIDGE_UNKNOWN_CHAIN", "chain not registered", false),
        ("LXP_BRIDGE_CHAIN_DISABLED", "chain disabled", true),
        ("LXP_BRIDGE_UNKNOWN_ASSET", "asset not registered", false),
        ("LXP_BRIDGE_PAUSED", "bridge paused", true),
        ("LXP_BRIDGE_NULLIFIED", "remote event already bridged", false),
        ("LXP_BRIDGE_CAP_EXCEEDED", "amount exceeds the asset cap", true),
        ("LXP_BRIDGE_BAD_SIGNATURE", "invalid attestor signature", false),
        ("LXP_BRIDGE_BELOW_THRESHOLD", "attestor signatures below threshold", false),
        ("LXP_BRIDGE_VAULT_MISMATCH", "vault is not the registered vault", false),
        ("LXP_BRIDGE_INVALID_REQUEST", "invalid bridge request", false),
        ("LXP_LAUNCHPAD_OVERFLOW", "uint256 overflow", false),
        ("LXP_LAUNCHPAD_DIVISION_BY_ZERO", "division by zero", false),
        ("LXP_LAUNCHPAD_INSUFFICIENT_INPUT", "insufficient input", false),
        ("LXP_LAUNCHPAD_INSUFFICIENT_LIQUIDITY", "insufficient liquidity", true),
        ("LXP_LAUNCHPAD_VIRTUAL_FLOOR_BREACHED", "virtual floor breached", false),
        ("LXP_LAUNCHPAD_SLIPPAGE_EXCEEDED", "slippage exceeded", true),
        ("LXP_LAUNCHPAD_DEADLINE_EXPIRED", "deadline expired", false),
        ("LXP_LAUNCHPAD_ZERO_ADDRESS", "zero address", false),
        ("LXP_LAUNCHPAD_ZERO_AMOUNT", "zero amount", false),
        ("LXP_LAUNCHPAD_UNKNOWN_MARKET", "unknown market", false),
        ("LXP_LAUNCHPAD_PAUSED", "market is paused", true),
        ("LXP_LAUNCHPAD_NOT_PAUSED", "market is not paused", true),
        ("LXP_LAUNCHPAD_NOT_GUARDIAN", "caller is not the market guardian", false),
        ("LXP_LAUNCHPAD_NOT_FEE_RIGHTS_HOLDER", "caller does not hold the market's fee rights", false),
        ("LXP_LAUNCHPAD_WRONG_STRATEGY", "wrong fee strategy", false),
        ("LXP_LAUNCHPAD_INVALID_STRATEGY", "invalid fee strategy", false),
        ("LXP_LAUNCHPAD_NO_FEES_ACCUMULATED", "no fees accumulated", true),
        ("LXP_LAUNCHPAD_AIRDROP_NOT_TRIGGERED", "airdrop not triggered", true),
        ("LXP_LAUNCHPAD_ALREADY_CLAIMED", "airdrop already claimed", false),
        ("LXP_LAUNCHPAD_INVALID_MARKET", "invalid market", false),
        ("LXP_LAUNCHPAD_UNAUTHORIZED", "not the launchpad params authority", false),
        ("LXP_LAUNCHPAD_HOLDING_HISTORY", "invalid holding history", false),
        ("LXP_LAUNCHPAD_UNSUPPORTED_HOLDING_EPOCH", "holding history does not cover epoch", false),
        ("LXP_LAUNCHPAD_INVALID_AIRDROP_EPOCH", "airdrop epoch not opened", true),
        ("LXP_LAUNCHPAD_LEGACY_AIRDROP_EPOCH", "airdrop epoch has no entitlement basis", false),
        ("LXP_LAUNCHPAD_AIRDROP_BASIS", "invalid airdrop entitlement basis", false),
        ("LXP_LAUNCHPAD_INVALID_PARAMS", "invalid params", false),
        ("LXP_LAUNCHPAD_INVALID_GENESIS", "invalid genesis", false),
        ("LXP_LAUNCHPAD_INVALID_RANGE", "invalid range", false),
        ("LXP_LAUNCHPAD_ALREADY_INITIALIZED", "already initialized", false),
        ("LXP_LAUNCHPAD_ALREADY_MINTED", "already minted", false),
        ("LXP_LAUNCHPAD_APPROVE_FAILED", "approve failed", false),
        ("LXP_LAUNCHPAD_DUPLICATE_POOL", "duplicate pool", false),
        ("LXP_LAUNCHPAD_DUPLICATE_TOKEN", "duplicate token", false),
        ("LXP_LAUNCHPAD_FEE_OUT_OF_RANGE", "fee out of range", false),
        ("LXP_LAUNCHPAD_INDEX_OUT_OF_BOUNDS", "index out of bounds", false),
        ("LXP_LAUNCHPAD_INSUFFICIENT_BALANCE", "insufficient balance", true),
        ("LXP_LAUNCHPAD_INSUFFICIENT_CREATION_FEE", "insufficient creation fee", true),
        ("LXP_LAUNCHPAD_INSUFFICIENT_SURPLUS", "insufficient surplus", true),
        ("LXP_LAUNCHPAD_INVALID_BALANCE", "invalid balance", false),
        ("LXP_LAUNCHPAD_INVALID_CONFIGURATION", "invalid configuration", false),
        ("LXP_LAUNCHPAD_INVALID_HOOK_RESPONSE", "invalid hook response", false),
        ("LXP_LAUNCHPAD_INVALID_IMPLEMENTATION", "invalid implementation", false),
        ("LXP_LAUNCHPAD_INVALID_ROLE_ACCOUNT", "invalid role account", false),
        ("LXP_LAUNCHPAD_LAST_DEFAULT_ADMIN", "last default admin", false),
        ("LXP_LAUNCHPAD_MISSING_ROLE", "missing role", false),
        ("LXP_LAUNCHPAD_MULTICALL_FAILED", "multicall failed", false),
        ("LXP_LAUNCHPAD_NON_ERC721_RECEIVER", "non erc721 receiver", false),
        ("LXP_LAUNCHPAD_NON_PAYABLE_UPGRADE", "non payable upgrade", false),
        ("LXP_LAUNCHPAD_NOT_APPROVED", "not approved", false),
        ("LXP_LAUNCHPAD_NOT_INITIALIZING", "not initializing", false),
        ("LXP_LAUNCHPAD_NOT_TOKEN_OWNER", "not token owner", false),
        ("LXP_LAUNCHPAD_OPTICAL_QUOTE_UNSUPPORTED", "optical quote unsupported", false),
        ("LXP_LAUNCHPAD_POOL_INDEX_MIGRATION_REQUIRED", "pool index migration required", false),
        ("LXP_LAUNCHPAD_REENTRANCY_GUARD_REENTRANT_CALL", "reentrancy guard reentrant call", false),
        ("LXP_LAUNCHPAD_SAME_TOKEN", "same token", false),
        ("LXP_LAUNCHPAD_TOKEN_NOT_FOUND", "token not found", false),
        ("LXP_LAUNCHPAD_TRANSFER_FAILED", "transfer failed", false),
        ("LXP_LAUNCHPAD_TRANSFER_FROM_FAILED", "transfer from failed", false),
        ("LXP_LAUNCHPAD_UUPS_NOT_THROUGH_ACTIVE_PROXY", "uups not through active proxy", false),
        ("LXP_LAUNCHPAD_UUPS_NOT_THROUGH_PROXY", "uups not through proxy", false),
        ("LXP_LAUNCHPAD_UNAUTHORIZED_UPGRADE", "unauthorized upgrade", false),
        ("LXP_LAUNCHPAD_UNEXECUTABLE_QUOTE", "unexecutable quote", false),
        ("LXP_LAUNCHPAD_UNSUPPORTED_SNAPSHOT_TOKEN", "unsupported snapshot token", false),
        ("LXP_LAUNCHPAD_UPGRADE_INITIALIZATION_FAILED", "upgrade initialization failed", false),
        ("LXP_LAUNCHPAD_INVALID_TOKEN", "invalid token", false),
        ("LXP_LAUNCHPAD_REENTRANT_CALL", "reentrant call", false),
        ("LXP_LAUNCHPAD_ACCESS_CONTROL_UNAUTHORIZED_ACCOUNT", "access control unauthorized account", false),
        ("LXP_LAUNCHPAD_RETIRED", "retired", false),
        ("LXP_LAUNCHPAD_FUTURE_LOOKUP", "future lookup", true),
        ("LXP_LAUNCHPAD_INSUFFICIENT_ALLOWANCE", "insufficient allowance", true),
        ("LXP_LAUNCHPAD_INVALID_PERMIT", "invalid permit", false),
        ("LXP_LAUNCHPAD_INVALID_POOL_BINDING", "invalid pool binding", false),
        ("LXP_LAUNCHPAD_PERMIT_EXPIRED", "permit expired", false),
        ("LXP_ANCHOR_CHECKPOINT_UNKNOWN", "checkpoint unknown", false),
        ("LXP_ANCHOR_GUARANTOR_UNKNOWN", "guarantor unknown", false),
        ("LXP_TOKENFACTORY_DENOM_EXISTS", "attempting to create a denom that already exists (has bank metadata)", false),
        ("LXP_TOKENFACTORY_UNAUTHORIZED", "unauthorized account", false),
        ("LXP_TOKENFACTORY_INVALID_DENOM", "invalid denom", false),
        ("LXP_TOKENFACTORY_SUBDENOM_TOO_LONG", "subdenom too long, max length is MaxSubdenomLength bytes", false),
        ("LXP_TOKENFACTORY_DENOM_DOES_NOT_EXIST", "denom does not exist", false),
        ("LXP_EXCHANGE_INVALID_MARKET", "invalid market", false),
        ("LXP_EXCHANGE_UNKNOWN_MARKET", "market is not listed or is disabled", false),
        ("LXP_EXCHANGE_NOT_MARGIN_ASSET", "asset is not the margin asset of an enabled market", false),
        ("LXP_EXCHANGE_KEEPER_MISSING", "layerxexchange keeper is not wired", false),
        ("LXP_ADDR_PANIC", "execution reverted: <recovered value>", false),
        ("LXP_ADDR_STATICCALL", "cannot call <method> from staticcall", false),
        ("LXP_ADDR_DELEGATECALL", "cannot delegatecall <method>", false),
        ("LXP_ADDR_EVM_NOT_ASSOCIATED", "EVM address is not associated", true),
        ("LXP_ADDR_PAX_NOT_ASSOCIATED", "pax address is not associated", true),
        ("LXP_ADDR_ALREADY_ASSOCIATED", "address is already associated with evm address", false),
        ("LXP_ADDR_EVM_NOT_BOUND", "EVM address is not bound to a LayerX DID", true),
        ("LXP_ADDR_DID_NOT_BOUND", "LayerX DID is not bound to an EVM address", true),
        ("LXP_ADDR_LAYERX_CHAIN_ID", "layerx binding: chain id does not fit 32 bytes", false),
        ("LXP_ADDR_LAYERX_SIGNATURE", "layerx binding: signature refused", false),
        ("LXP_ADDR_LAYERX_ADDRESS_BOUND", "layerx binding: evm address is already bound to a did", false),
        ("LXP_ADDR_LAYERX_DID_BOUND", "layerx binding: did is already bound to an evm address", false),
        ("LXP_ADDR_LAYERX_NOT_BOUND", "layerx binding: evm address is not bound to a did", true),
        ("LXP_ADDR_LAYERX_NONCE_EXHAUSTED", "layerx binding: nonce exhausted", false),
        ("LXP_ADDR_LAYERX_NON_CANONICAL_KEY", "layerx binding: did public key is not canonical", false),
        ("LXP_ADDR_LAYERX_SIGNATURE_LENGTH", "layerx binding: signature must be 64 bytes", false),
        ("LXP_FEETOKEN_KEEPER_MISSING", "feetoken: fee-token EVM keeper is unavailable", false),
        ("LXP_FEETOKEN_DELEGATECALL", "cannot delegatecall feeToken", false),
        ("LXP_FEETOKEN_STATICCALL", "cannot call a feeToken state change from staticcall", false),
        ("LXP_FEETOKEN_UNKNOWN_METHOD", "feetoken: unknown method", false),
        ("LXP_FEETOKEN_SWITCH_OFF", "fee token preference: fee-token switch is off", true),
        ("LXP_FEETOKEN_DENOM_NOT_ALLOWED", "fee token preference: denom is not allowed", false),
        ("LXP_PRICEFEED_DELEGATECALL", "cannot delegatecall pricefeed", false),
        ("LXP_PRICEFEED_STATICCALL", "cannot call pricefeed <method> from staticcall", false),
        ("LXP_PRICEFEED_KEEPER_MISSING", "pricefeed: the pricefeed keeper is not wired into this application", false),
        ("LXP_PRICEFEED_BATCH_TOO_LARGE", "getPrices takes at most 64 market ids", false),
        ("LXP_PRECOMPILE_NO_CONTEXT", "cannot get context from EVM", false),
        ("LXP_PRECOMPILE_UNKNOWN_METHOD", "no method with id: <selector>", false),
        ("LXP_PRECOMPILE_INPUT_TOO_SHORT", "input too short to extract method ID", false),
        ("LXP_PRECOMPILE_ARG_COUNT", "expected N arguments but got M", false),
        ("LXP_PRECOMPILE_NON_PAYABLE", "sending funds to a non-payable function", false),
        ("LXP_PRECOMPILE_WEI_REMAINDER", "selected precompile function does not allow payment with non-zero wei remainder", false),
        ("LXP_PRECOMPILE_INVALID_ADDR", "invalid addr", false),
        ("LXP_AGENT_NOT_ACTIVE", "agent function not active", false),
        ("LXP_AGENT_ABI_DECODE", "argument decode failed", false),
        ("LXP_AGENT_READ_ONLY", "write under staticcall", false),
        ("LXP_AGENT_DELEGATECALL", "cannot delegatecall an agent function", false),
        ("LXP_AGENT_OVERFLOW", "result out of range", false),
        ("LXP_AGENT_BATCH_TOO_LARGE", "batch over the cap (cap set at activation rehearsal)", false),
        ("LXP_AGENT_OROB_ORACLE_PRICE", "oraclePrice cannot be zero", false),
        ("LXP_AGENT_OROB_OFFSET_RANGE", "offset out of range", false),
        ("LXP_AGENT_CLEARING_LENGTH_MISMATCH", "buy or sell arrays length mismatch", false),
        ("LXP_AGENT_ORACLE_NO_FEEDS", "no feeds provided", false),
        ("LXP_AGENT_ORACLE_NO_CONFIDENT_FEEDS", "no feeds with non-zero confidence", false),
        ("LXP_AGENT_ORACLE_NOT_SIGNER", "caller is not a validator oracle signer", false),
        ("LXP_AGENT_ORACLE_PRICE", "invalid price", false),
        ("LXP_AGENT_ORACLE_CONFIDENCE", "invalid confidence", false),
        ("LXP_AGENT_POFQ_LENGTH_MISMATCH", "array length mismatch", false),
        ("LXP_AGENT_POFQ_DECAY_RANGE", "decayBps must be < 10000", false),
        ("LXP_AGENT_SCHEDULER_JOB_NOT_FOUND", "job not found", false),
        ("LXP_AGENT_SCHEDULER_UNAUTHORIZED", "unauthorized", false),
        ("LXP_AGENT_SCHEDULER_HORIZON_EXCEEDED", "horizon exceeded", false),
        ("LXP_AGENT_SCHEDULER_PAST_BLOCK", "target block is in the past", false),
        ("LXP_AGENT_SCHEDULER_MAX_JOBS", "max jobs exceeded", true),
        ("LXP_AGENT_SCHEDULER_DEPOSIT_TOO_LOW", "deposit too low", false),
        ("LXP_AGENT_SCHEDULER_INVALID_GAS_LIMIT", "invalid gas limit", false),
        ("LXP_AGENT_SCHEDULER_INVALID_TARGET", "invalid target", false),
        ("LXP_AGENT_SCHEDULER_JOB_INACTIVE", "job inactive", false),
        ("LXP_AGENT_SCHEDULER_ESCROW", "escrow deposit failed", false),
        ("LXP_AGENT_STREAMS_INVALID_PAYEE", "invalid payee", false),
        ("LXP_AGENT_STREAMS_SELF_PAYMENT", "self payment", false),
        ("LXP_AGENT_STREAMS_UNKNOWN_TOKEN", "token has no assetId mapping", false),
        ("LXP_AGENT_TEE_UNKNOWN_FAMILY", "unknown family", false),
        ("LXP_AGENT_TEE_NO_ROOTS", "no roots loaded", true),
        ("LXP_AGENT_TEE_INVALID_QUOTE", "invalid quote", false),
        ("LXP_AGENT_TEE_UNTRUSTED_CHAIN", "untrusted chain", false),
        ("LXP_AGENT_TEE_STALE", "attestation stale", false),
        ("LXP_AGENT_TEE_DEBUG_REFUSED", "debug enclave refused", false),
        ("LXP_AGENT_TEE_REPORT_DATA_MISMATCH", "report data mismatch", false),
        ("LXP_AGENT_TEE_UNAUTHORIZED_UPDATE", "unauthorized root update", false),
        ("LXP_AGENT_SCHEDULER_CALLDATA_TOO_LARGE", "scheduler calldata too large", false),
        ("LXP_PERPS_INVALID_PARAMS", "invalid params", false),
        ("LXP_PERPS_UNKNOWN_MARKET", "unknown market", false),
        ("LXP_PERPS_MARKET_DISABLED", "market disabled", true),
        ("LXP_PERPS_PRICE_STALE", "price stale", true),
        ("LXP_PERPS_ZERO_AMOUNT", "zero amount", false),
        ("LXP_PERPS_UNSUPPORTED_COLLATERAL", "unsupported collateral", false),
        ("LXP_PERPS_INSUFFICIENT_COLLATERAL", "insufficient collateral", true),
        ("LXP_PERPS_INSUFFICIENT_MARGIN", "insufficient margin", true),
        ("LXP_PERPS_LEVERAGE_TOO_HIGH", "leverage too high", false),
        ("LXP_PERPS_TICK_SIZE", "tick size", false),
        ("LXP_PERPS_LOT_SIZE", "lot size", false),
        ("LXP_PERPS_MIN_ORDER_VALUE", "min order value", false),
        ("LXP_PERPS_MAX_ORDER_VALUE", "max order value", false),
        ("LXP_PERPS_OPEN_INTEREST_CAP", "open interest cap", true),
        ("LXP_PERPS_INVALID_TIME_IN_FORCE", "invalid time in force", false),
        ("LXP_PERPS_INVALID_ORDER_TYPE", "invalid order type", false),
        ("LXP_PERPS_POST_ONLY_WOULD_CROSS", "post only would cross", false),
        ("LXP_PERPS_FOK_NOT_FILLED", "fok not filled", true),
        ("LXP_PERPS_NO_LIQUIDITY", "no liquidity", true),
        ("LXP_PERPS_SLIPPAGE_EXCEEDED", "slippage exceeded", true),
        ("LXP_PERPS_DEADLINE_EXPIRED", "deadline expired", false),
        ("LXP_PERPS_REDUCE_ONLY_VIOLATION", "reduce only violation", false),
        ("LXP_PERPS_DUPLICATE_CLOID", "duplicate cloid", false),
        ("LXP_PERPS_UNKNOWN_ORDER", "unknown order", false),
        ("LXP_PERPS_NOT_ORDER_HOLDER", "not order holder", false),
        ("LXP_PERPS_UNKNOWN_POSITION", "unknown position", false),
        ("LXP_PERPS_NOT_POSITION_HOLDER", "not position holder", false),
        ("LXP_PERPS_INVALID_TRIGGER_PRICE", "invalid trigger price", false),
        ("LXP_PERPS_TRIGGER_NOT_REACHED", "trigger not reached", false),
        ("LXP_PERPS_TOO_MANY_OPEN_ORDERS", "too many open orders", true),
        ("LXP_PERPS_CROSS_MARGIN_ONLY", "cross margin only", false),
        ("LXP_PERPS_NOT_LIQUIDATABLE", "not liquidatable", false),
        ("LXP_PERPS_LIQUIDATION_COOLDOWN", "liquidation cooldown", true),
        ("LXP_PERPS_UNAUTHORIZED", "unauthorized", false),
        ("LXP_PERPS_STATIC_CALL", "static call", false),
        ("LXP_PERPS_DELEGATECALL", "delegatecall", false),
        ("LXP_PERPS_OVERFLOW", "overflow", false),
        ("LXP_PERPS_INVALID_GENESIS", "invalid genesis", false),
        ("LXP_PERPS_CLOSE_SIZE_EXCEEDS_POSITION", "close size exceeds position", false),
        ("LXP_PERPS_SELF_TRANSFER", "self transfer", false),
        ("LXP_PERPS_ZERO_ADDRESS", "zero address", false),
        ("LXP_PERPS_NO_ACCOUNT", "no account", false),
        ("LXP_PERPS_TOKEN_TRANSFER_FAILED", "token transfer failed", false),
        ("LXP_PERPS_PAUSED", "paused", true),
        ("LXP_PRICEFEED_UNAUTHORIZED", "unauthorized", false),
        ("LXP_PRICEFEED_INVALID_PARAMS", "invalid params", false),
        ("LXP_PRICEFEED_INVALID_GENESIS", "invalid genesis", false),
        ("LXP_PRICEFEED_NOT_VALIDATOR", "not a bonded validator", false),
        ("LXP_PRICEFEED_INVALID_KEY", "feed key must be a 33-byte compressed secp256k1 public key", false),
        ("LXP_PRICEFEED_KEY_IN_USE", "feed account is registered to another validator", false),
        ("LXP_PRICEFEED_NO_KEY", "validator has no feed key", false),
        ("LXP_PRICEFEED_UNKNOWN_MARKET", "market is not listed", false),
        ("LXP_PRICEFEED_UNREGISTERED_FEEDER", "feeder is not a registered feed account", false),
        ("LXP_PRICEFEED_RATE_LIMITED", "the validator has already submitted prices at this height", true),
        ("LXP_PRICEFEED_TOO_MANY_OBSERVATIONS", "too many observations in one submission", false),
        ("LXP_PRICEFEED_SUBMISSION_TOO_LARGE", "submission is over the byte bound", false),
        ("LXP_PRICEFEED_DUPLICATE_MARKET", "a submission carries one observation per market", false),
        ("LXP_PRICEFEED_SUBMISSION_ALONE", "price submissions cannot be in the same tx as other messages", false),
        ("LXP_PRICEFEED_INVALID_OBSERVATION", "invalid observation", false),
    ];
}
