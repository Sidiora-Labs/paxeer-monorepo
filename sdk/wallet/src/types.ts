/** Shared SDK types — kept dependency-light so the SDK works in any JS env. */

export interface PaxeerWalletConfig {
  /** Base URL of the wallet API (e.g. https://wallet.example). */
  apiUrl: string;
  /** Supabase project URL. */
  supabaseUrl: string;
  /** Supabase publishable / anon key. Safe to ship to browsers. */
  supabaseAnonKey: string;
  /** Optional fetch override (useful in tests / SSR). */
  fetch?: typeof fetch;
}

export interface PublicWallet {
  id: string;
  address: `0x${string}`;
  chain_id: number;
  created_at: string;
  last_used_at: string | null;
}

export interface ChainInfo {
  id: number;
  rpc_url: string;
  explorer_url: string | null;
}

export interface TxRequest {
  to?: `0x${string}`;
  /** Decimal string in wei. */
  value?: string | bigint;
  data?: `0x${string}`;
  /** Decimal string. */
  gas?: string | bigint;
  maxFeePerGas?: string | bigint;
  maxPriorityFeePerGas?: string | bigint;
  nonce?: number;
  chainId?: number;
}

export interface SignTxResponse {
  signed_tx: `0x${string}`;
  address: `0x${string}`;
  chain_id: number;
}

export interface SubmittedSendTxResponse {
  tx_hash: `0x${string}`;
  address: `0x${string}`;
  chain_id: number;
  receipt?: SequencerReceiptAnswer;
}

export interface SendTxOutcomeUnknown {
  error: 'outcome_unknown';
  tx_hash: `0x${string}`;
  nonce: number;
  retry: 'poll_receipt';
  must_not_resubmit: true;
  receipt?: never;
}

export interface SendTxHeld {
  status: 'held';
  tx_hash: `0x${string}`;
  nonce: number;
  retry: 'poll_receipt';
  receipt?: never;
}

export type SendTxResponse = SubmittedSendTxResponse | SendTxOutcomeUnknown | SendTxHeld;

type SendTxResponseExpectation = {
  readonly chainId?: number;
  readonly account?: string;
};

/** Validate submitted transfers and bind any returned chain and signer to the request. */
export function assertSendTxResponse(
  value: unknown,
  expected: SendTxResponseExpectation = {}
): asserts value is SendTxResponse {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new TypeError('malformed send transaction response');
  const answer = value as Record<string, unknown>;
  if (typeof answer.tx_hash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(answer.tx_hash))
    throw new TypeError('malformed send transaction response');
  const accepted = answer.error === 'outcome_unknown' || answer.status === 'held';
  if (
    accepted &&
    (typeof answer.nonce !== 'number' ||
      !Number.isSafeInteger(answer.nonce) ||
      answer.nonce < 0 ||
      answer.retry !== 'poll_receipt' ||
      (answer.error === 'outcome_unknown' && answer.must_not_resubmit !== true))
  )
    throw new TypeError('malformed send transaction response');
  if (!accepted || answer.address !== undefined) {
    if (typeof answer.address !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(answer.address))
      throw new TypeError('malformed send transaction response');
    if (
      expected.account !== undefined &&
      answer.address.toLowerCase() !== expected.account.toLowerCase()
    )
      throw new TypeError('send response signer differs from the connected account');
  }
  if (
    (!accepted || answer.chain_id !== undefined) &&
    (typeof answer.chain_id !== 'number' ||
      !Number.isSafeInteger(answer.chain_id) ||
      answer.chain_id <= 0)
  )
    throw new TypeError('malformed send transaction response');
  if (
    answer.chain_id !== undefined &&
    expected.chainId !== undefined &&
    answer.chain_id !== expected.chainId
  )
    throw new TypeError('send response chain differs from the requested chain');
}

export interface SignMessageResponse {
  signature: `0x${string}`;
  address: `0x${string}`;
}

export class PaxeerWalletError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status?: number,
    public readonly detail?: unknown
  ) {
    super(message);
    this.name = 'PaxeerWalletError';
  }
}

export class FundedUnsupportedError extends PaxeerWalletError {
  constructor() {
    super(
      'Funded accounts are retired; use an embedded or injected wallet.',
      'FUNDED_UNSUPPORTED',
      410
    );
    this.name = 'FundedUnsupportedError';
  }
}

/* ============================================================================
 * Retired funded compatibility types
 * ========================================================================== */

/** Stable machine-friendly deny codes returned by the funded policy engine. */
export type FundedDenyCode =
  | 'ACCOUNT_BREACHED'
  | 'ACCOUNT_CLOSED'
  | 'WITHDRAWAL_BLOCKED'
  | 'CONTRACT_CREATION_BLOCKED'
  | 'CONTRACT_NOT_WHITELISTED'
  | 'NATIVE_VALUE_NOT_ALLOWED'
  | 'APPROVE_SPENDER_NOT_WHITELISTED'
  | 'INVALID_TX_SHAPE';

/** Funded account state machine, see HANDOFF.md §6.2. */
export type FundedAccountStatus =
  | 'pending_funding'
  | 'active'
  | 'scale_eligible'
  | 'payout_eligible'
  | 'breached_daily'
  | 'breached_max'
  | 'closed';

/** Single (contract, selector) row from the tier whitelist. */
export interface FundedWhitelistEntry {
  contract_address: string;
  /** First 4 bytes of calldata (`0xabcdef12`) or `null` for wildcard match. */
  selector: string | null;
  allow_native_value: boolean;
  label: string;
}

/** Public tier definition exposed by `GET /v1/funded/tiers`. */
export interface FundedTier {
  tier_id: string;
  label: string;
  /** Raw initial USDL collateral, base units (e.g. "25000000000" for 25K @ 6dp). */
  initial_usdl_units: string;
  initial_usdl_decimals: number;
  /** Initial native PAX gas grant in wei. */
  initial_pax_wei: string;
  /** Daily drawdown limit in basis points (1500 = 15%). */
  max_daily_dd_bps: number;
  /** Total drawdown limit in basis points (2500 = 25%). */
  max_total_dd_bps: number;
  /** Equity peak (USD, 6dp) that flips status to scale_eligible. */
  scale_threshold_usd: string;
  /** Equity peak (USD, 6dp) that flips status to payout_eligible. */
  payout_threshold_usd: string;
  /** Profit share taken on payout (1000 = 10%). */
  capital_fee_bps: number;
  whitelist: FundedWhitelistEntry[];
}

/** Funded account row returned by `/v1/funded/me` and `/v1/funded/provision`. */
export interface FundedAccount {
  id: string;
  tier_id: string;
  status: FundedAccountStatus;
  /** USD value (6dp) at provision time. */
  starting_value_usd: string;
  /** Highest equity ever observed (USD, 6dp). Drives milestone transitions. */
  peak_value_usd: string;
  /** Current equity from the latest evaluator tick (USD, 6dp). */
  current_value_usd: string | null;
  /** Equity at the start of the current daily window (USD, 6dp). */
  daily_start_value_usd: string | null;
  /** Timestamp of the last daily window rollover. */
  daily_start_at: string | null;
  /** When the evaluator last touched this row. */
  last_eval_at: string | null;
  /** Disbursement tx hashes — present once funding completes. */
  funding_tx_hashes: { usdl?: string; pax?: string };
  /** Profit share owed once user reaches payout_eligible (USD, 6dp). */
  capital_fee_owed_usd: string;
  /** Free-form description present iff status is breached_*. */
  breached_reason: string | null;
  created_at: string;
}

/** Compact tier params returned alongside `/v1/funded/me`. */
export interface FundedTierSummary {
  tier_id: string;
  label: string;
  max_daily_dd_bps: number;
  max_total_dd_bps: number;
  scale_threshold_usd: string;
  payout_threshold_usd: string;
  capital_fee_bps: number;
}

/** Live on-chain balances for the funded wallet. */
export interface FundedBalances {
  pax_wei: string | null;
  usdl_units: string | null;
  usdl_decimals: number;
}

/** Response from `GET /v1/funded/me`. */
export interface FundedSelfResponse {
  wallet: PublicWallet & { kind: 'funded' };
  funded_account: FundedAccount;
  tier: FundedTierSummary | null;
  balances: FundedBalances;
  whitelist: FundedWhitelistEntry[];
}

/**
 * Disbursement details. Shape varies between fresh provision (returns the
 * full `disburseTier` payload) and idempotent retry (returns the persisted
 * `funding_tx_hashes` blob). Both forms are normalised here.
 */
export interface FundedFundingTxHashes {
  usdl?: string;
  pax?: string;
  usdl_tx_hash?: string;
  pax_tx_hash?: string;
  tier_id?: string;
  usdl_amount?: string;
  pax_amount_wei?: string;
}

/** Response from `POST /v1/funded/provision`. */
export interface FundedProvisionResponse {
  wallet: PublicWallet & { kind: 'funded' };
  funded_account: FundedAccount;
  funding: {
    status: 'funded' | 'already_funded';
    tx_hashes: FundedFundingTxHashes;
  };
}

/** Structured 403 body returned when the funded policy denies a tx. */
export interface FundedDenyDetail {
  error: FundedDenyCode;
  message: string;
  contract?: string;
  selector?: string;
  spender?: string;
  status?: FundedAccountStatus;
}

/* ============================================================================
 * Shared endpoint, kernel and human service shapes
 * ========================================================================== */

export type JsonRpcParams = readonly unknown[];

export interface JsonRpcCall {
  method: string;
  params: JsonRpcParams;
}

export interface JsonRpcErrorObject {
  code: number;
  message: string;
  data?: unknown;
}

export type JsonRpcOutcome<T = unknown> =
  | { ok: true; result: T }
  | { ok: false; error: JsonRpcErrorObject };

export interface UnifiedAccountDocument {
  evm_address: `0x${string}` | null;
  pax_address: string | null;
  layerx_did: string | null;
  layerx_account: string | null;
  bound: boolean;
}

export interface ChainAccount {
  account: UnifiedAccountDocument;
  paxeer: { address: string; balance: string; nonce: string; height: string };
}

export interface BankBalance {
  denom: string;
  amount: string;
}

export interface Balances {
  account: UnifiedAccountDocument;
  height: string;
  balances: BankBalance[];
}

export interface BankAsset {
  asset_id: string;
  denom: string | null;
  kind: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  supply: string | null;
}

export interface AssetPage {
  height: string;
  assets: BankAsset[];
  joined_limit: number;
}

export interface Capabilities {
  exchange: boolean;
  bridge: boolean;
  launchpad: boolean;
  probed_at: number;
  rpc_height: string;
}

export type KernelReason = 'available' | 'not_configured' | 'unreachable' | 'consensus_unavailable';

export interface ConsensusHead {
  latest_height: string;
  latest_block_hash: string;
  latest_app_hash: string;
  catching_up: boolean;
}

export interface NetworkHead {
  network_id: string;
  paxeer: { chain_id: `0x${string}`; latest_block: `0x${string}` };
  consensus: ConsensusHead | null;
  consensus_reason: 'consensus_unavailable' | null;
}

export interface HistoryAssetMetadata {
  asset: string;
  chain: 'layerx' | 'paxeer';
  kind: string;
  address: string | null;
  denom: string | null;
  symbol: string | null;
  decimals: number | null;
  native_id: string | null;
  pointer: string | null;
  metadata: unknown;
}

export interface HistoryItem {
  id: string;
  height_or_seq: string;
  chain: 'layerx' | 'paxeer';
  kind: string;
  direction: 'in' | 'out';
  account: string;
  counterparty: string | null;
  asset: string;
  amount: string;
  tx_id: string;
  ordinal: string;
  final: boolean;
  decoded: unknown;
  asset_metadata: HistoryAssetMetadata | null;
  /** @deprecated Use ChainHistoryItem, which has no side label. */
  side: 'layerx' | 'paxeer';
}

export interface HistoryPage {
  account: UnifiedAccountDocument;
  /** @deprecated Use ChainHistoryPage for a single chain account. */
  accounts: { side: 'layerx' | 'paxeer'; account: string }[];
  items: HistoryItem[];
  next_cursor: string | null;
}

export type ChainHistoryItem = Omit<HistoryItem, 'chain' | 'side'>;

export interface ChainHistoryPage {
  account: string;
  items: ChainHistoryItem[];
  next_cursor: string | null;
}

export interface HistoryQuery {
  limit?: number;
  kind?: string;
}

export type KernelBackendName =
  | 'core_agent_boundary'
  | 'public_core'
  | 'identity'
  | 'program_registry';

export interface KernelAvailable {
  available: true;
  reason: 'available';
}

export interface KernelUnavailableState {
  available: false;
  reason: Exclude<KernelReason, 'available'>;
  backend: KernelBackendName | null;
}

export type KernelAvailabilityState = KernelAvailable | KernelUnavailableState;

export type KernelRead<T> = { available: true; result: T } | KernelUnavailableState;

export type KernelDocument = ChainAccount | Balances | SequencerReceiptAnswer | null;

export interface HumanMoney {
  amount: string;
  currency: string;
}

export type IntentEndpointKind = 'paxeer-wallet' | 'human' | 'agent' | 'agent-budget';

export interface IntentEndpoint {
  kind: IntentEndpointKind;
  account?: string;
}

export type IntentDomain = 'paxeer' | 'layerx';

export interface PlanIntentRequest {
  source: IntentEndpoint;
  destination: IntentEndpoint;
  asset_id: string;
  money: HumanMoney;
  constraints: { deadline: string; max_fee: HumanMoney; allow_top_up: boolean };
}

export interface IntentLeg {
  to?: Hex;
  value?: string;
  calldata?: Hex;
  nonce?: number;
  chain_id?: number;
  gas_limit?: number;
  max_fee_per_gas?: string;
  max_priority_fee_per_gas?: string;
  index: number;
  mechanism: string;
  domain: IntentDomain;
  source: IntentEndpoint;
  destination: IntentEndpoint;
  money: HumanMoney;
  fee: HumanMoney;
  tx_hash?: string;
}

export interface IntentSigningRequirement {
  leg_index: number;
  action_key: string;
  signing_context: string;
  authority: string;
}

export interface IntentPlan {
  plan_digest: string;
  journey_kind: string;
  total_fee: HumanMoney;
  legs: IntentLeg[];
  signing_requirements: IntentSigningRequirement[];
}

export interface IntentLegBinding {
  leg_index: number;
  action_key: string;
  actor: string;
  authority: string;
  relationship: string;
  /** Pending-tag EVM nonce of the leg sender (human decision.1003). */
  account_sequence: number;
  tx_hash?: string;
  not_before: number;
  not_after: number;
  fee_limit: HumanMoney;
}

export interface SubmitPlanRequest {
  plan_digest: string;
  signed_digest: string;
  bindings: IntentLegBinding[];
}

export type JourneyState =
  | 'getting-ready'
  | 'sending'
  | 'processing'
  | 'done'
  | 'done-finalised'
  | 'still-checking'
  | 'refused'
  | 'waiting-for-you'
  | 'closed'
  | 'awaiting-approval';

export interface IntentSubmission {
  journey_id: string;
  plan_digest: string;
  state: JourneyState;
  state_copy_key: string;
}

export type EvidenceClass =
  | 'local-journey-state'
  | 'submission-record'
  | 'layerx-receipt'
  | 'checkpoint-proof'
  | 'paxeer-finality'
  | 'typed-refusal'
  | 'approval-hold'
  | 'wallet-ack';

export type VerificationLevel =
  | 'unverified'
  | 'receipt-verified'
  | 'checkpoint-finalised'
  | 'paxeer-finalised';

export interface EvidenceRef {
  evidence_id: string;
  class: EvidenceClass;
  verification: VerificationLevel;
  tx_hash?: string;
}

export interface JourneyStage {
  tx_hash?: Hex;
  nonce?: number;
  stage_id: string;
  copy_key: string;
  state: JourneyState;
  evidence: EvidenceRef[];
}

export type JourneyKind =
  | 'onboarding'
  | 'wallet-binding'
  | 'deposit'
  | 'withdraw'
  | 'exit'
  | 'move'
  | 'agent-create'
  | 'agent-fund'
  | 'agent-pause'
  | 'agent-retire';

export interface Journey {
  journey_id: string;
  kind: JourneyKind;
  state: JourneyState;
  state_copy_key: string;
  stages: JourneyStage[];
  evidence: EvidenceRef[];
  started_at: string;
  updated_at: string;
  refusal?: Record<string, unknown>;
  wallet_request?: Record<string, unknown>;
}

export interface HumanErrorBody {
  code: string;
  copy_key: string;
  retry: 'retriable' | 'retriable-after' | 'structural' | 'final';
  retry_after_ms?: number;
  field?: string;
}

export type ExplorerRung = SequencerRung;

export type SequencerRung = 'submitted' | 'receipted' | 'committed';

export interface SequencerReceiptView {
  seq: Hex;
  height: Hex;
  index: Hex;
  timestamp: Hex;
  status: Hex;
  returnData: Hex;
  logs: { address: Hex; topics: Hex[]; data: Hex; logIndex: Hex }[];
  gasUsed: Hex;
  cumulativeGasUsed: Hex;
  effectiveGasPrice: Hex;
  paymentDenom: string;
  feeDenom: string;
  feeAmount: Hex;
  sponsor: Hex;
  from: Hex;
  to: Hex;
  contractAddress: Hex;
  vmError: string;
  keyId: Hex;
  signingKey: Hex;
  receipt: Hex;
}

export type SequencerReceiptAnswer = { txHash: Hex; nonce: Hex } & (
  | ({ rung: 'submitted'; blockNumber?: never; blockHash?: never } & {
      [K in keyof SequencerReceiptView]?: never;
    })
  | (SequencerReceiptView & { rung: 'receipted'; blockNumber?: never; blockHash?: never })
  | (SequencerReceiptView & { rung: 'committed'; blockNumber: Hex; blockHash: Hex })
);

export interface ReceiptKeyPin {
  readonly keyId: Hex;
  readonly publicKey: Hex;
  readonly firstHeight: bigint;
  readonly lastHeight: bigint;
}

export interface ExplorerTransactionStatus {
  rung: ExplorerRung;
  block_number: number | null;
  committed_height: number | null;
}

/* ============================================================================
 * EIP-1193 provider
 * ========================================================================== */

export type Hex = `0x${string}`;

export interface RequestArguments {
  readonly method: string;
  readonly params?: readonly unknown[] | Record<string, unknown>;
}

export type ProviderEvent =
  | 'connect'
  | 'disconnect'
  | 'accountsChanged'
  | 'chainChanged'
  | 'message';

export type ProviderListener = (...args: unknown[]) => void;

export interface Eip1193Provider {
  request(args: RequestArguments): Promise<unknown>;
  on(event: ProviderEvent, listener: ProviderListener): unknown;
  removeListener(event: ProviderEvent, listener: ProviderListener): unknown;
}

export interface ProviderConnectInfo {
  chainId: Hex;
}

export interface TransactionParams {
  from?: Hex;
  to?: Hex;
  value?: Hex;
  data?: Hex;
  gas?: Hex;
  maxFeePerGas?: Hex;
  maxPriorityFeePerGas?: Hex;
  nonce?: Hex;
  chainId?: Hex;
}

export type UintInput = string | number | bigint;

export interface SponsoredCall {
  to: Hex;
  value: UintInput;
  data: Hex;
}

export interface SponsorQuote {
  sponsor: Hex;
  token: Hex;
  maxTokenAmount: UintInput;
  tokenAmount: UintInput;
  deadline: UintInput;
  quoteNonce: UintInput;
  gasCost: UintInput;
}

export interface SponsoredBatchConstruction {
  kind: 'sponsored_batch';
  chainId: UintInput;
  account: Hex;
  nonce: UintInput;
  calls: SponsoredCall[];
  quote: SponsorQuote;
}

export interface Eip7702AuthorizationConstruction {
  kind: 'eip7702_authorization';
  chainId: UintInput;
  address: Hex;
  nonce: UintInput;
}

export type DigestConstruction = SponsoredBatchConstruction | Eip7702AuthorizationConstruction;

export interface WireSponsoredBatch {
  kind: 'sponsored_batch';
  chainId: string;
  account: Hex;
  nonce: string;
  calls: { to: Hex; value: string; data: Hex }[];
  quote: {
    sponsor: Hex;
    token: Hex;
    maxTokenAmount: string;
    tokenAmount: string;
    deadline: string;
    quoteNonce: string;
    gasCost: string;
  };
}

export interface WireEip7702Authorization {
  kind: 'eip7702_authorization';
  chainId: string;
  address: Hex;
  nonce: string;
}

export type WireDigestConstruction = WireSponsoredBatch | WireEip7702Authorization;

export interface SignTypedDataResponse {
  signature: Hex;
  address: Hex;
}

export interface SignDigestResponse {
  signature: Hex;
  address: Hex;
}

export interface TypedDataPayload {
  domain?: Record<string, unknown>;
  types: Record<string, unknown>;
  primaryType: string;
  message: Record<string, unknown>;
}

export interface SponsoredSubmitRequest {
  chain_id: string;
  account: `0x${string}`;
  to: `0x${string}`;
  data: `0x${string}`;
  value: string;
  construction: WireSponsoredBatch;
  account_signature: `0x${string}`;
  relayer_signature: `0x${string}`;
}

export interface SponsoredSubmitResponse {
  tx_hash: `0x${string}`;
}
