import type { ConnectConfig } from '../config.js';
import { RelayWalletConnectAdapter } from './adapter.js';

export function createWalletConnectAdapter(config: ConnectConfig): WalletConnectAdapter {
  return config.walletConnectProjectId?.trim()
    ? new RelayWalletConnectAdapter(config)
    : createUnavailableWalletConnectAdapter();
}

export type OriginStatus = 'verified' | 'attested' | 'unverified';

export interface PeerMetadata {
  name: string;
  url: string;
  icons: string[];
}

export interface RelaySession {
  topic: string;
  peer: PeerMetadata;
  origin: string;
  origin_status: OriginStatus;
  accounts: string[];
  chains: string[];
  methods: string[];
  events: string[];
  created_at: string;
  last_used_at: string;
  expires_at: string;
}

export interface RelayProposal {
  id: string;
  pairing_id: string;
  peer: PeerMetadata;
  origin: string;
  origin_status: OriginStatus;
  chains: string[];
  methods: string[];
  events: string[];
  expires_at: string;
}

export interface RelayRequest {
  id: string;
  topic: string;
  method: string;
  params: unknown;
  chain_id: number;
  expires_at: string;
}

export type WalletResponse =
  | { result: unknown; error?: never }
  | { error: { code: number; message: string }; result?: never };

export interface PairingInput {
  uri: string;
  owner: string;
  source: 'paste' | 'scan' | 'deeplink' | 'browser';
  origin?: string;
  browser_session?: string;
}

export interface ProposalApproval {
  accounts: string[];
  methods: string[];
  events: string[];
}

export type RelayEvent =
  | { type: 'proposal'; proposal: RelayProposal }
  | { type: 'request'; request: RelayRequest }
  | { type: 'session_updated'; session: RelaySession }
  | { type: 'session_deleted'; topic: string }
  | { type: 'expired'; id: string };

/** All response payloads originate in the wallet; this port has no signing operation. */
export interface WalletConnectAdapter {
  readonly available: boolean;
  pair(input: PairingInput): Promise<{ pairing_id: string }>;
  approve(id: string, approval: ProposalApproval): Promise<RelaySession>;
  reject(id: string, reason?: string): Promise<void>;
  /**
   * Resolve after relay acknowledgement. The (topic, id) pair identifies one logical answer:
   * retries after a lost acknowledgement must be idempotent and carry the same response.
   */
  respond(topic: string, id: string, response: WalletResponse): Promise<void>;
  extend(topic: string): Promise<void>;
  disconnect(topic: string): Promise<void>;
  sessions(): Promise<RelaySession[]>;
  subscribe(listener: (event: RelayEvent) => void): () => void;
  close(): Promise<void>;
}

export class WalletConnectUnavailableError extends Error {
  readonly code = 'walletconnect_unavailable';
  readonly statusCode = 503;

  constructor() {
    super('dApp connections are unavailable.');
    this.name = 'WalletConnectUnavailableError';
  }
}

export function createUnavailableWalletConnectAdapter(): WalletConnectAdapter {
  const unavailable = async (): Promise<never> => {
    throw new WalletConnectUnavailableError();
  };
  return {
    available: false,
    pair: unavailable,
    approve: unavailable,
    reject: unavailable,
    respond: unavailable,
    extend: unavailable,
    disconnect: unavailable,
    sessions: async () => [],
    subscribe: () => () => {},
    close: async () => {},
  };
}
