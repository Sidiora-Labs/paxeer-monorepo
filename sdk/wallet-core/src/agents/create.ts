import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes } from '@noble/hashes/utils.js';
import { AgentValidationError, assertAgentAddress, type AgentAddress } from './policy.js';

export interface AgentWallet {
  id: string;
  address: AgentAddress;
  chain_id: number;
}

/** Structural ports accepted by the SDK OwnerClient and AgentClient. */
export interface AgentCreationOwnerClient {
  claim(did: string, claim: { expires: string; signature: string }): Promise<{ did: string; owner_user_id: string }>;
}

export interface AgentCreationClient {
  challenge(body: { did: string }): Promise<{ did: string; nonce: string; expires_in: number; message: string }>;
  verify(body: { did: string; public_key: string; nonce: string; signature: string }): Promise<{
    did: string; token: string; is_frozen: boolean;
  }>;
  provision(body: { bind_signature?: string }, signing: { privateKey: Uint8Array; keyId: string }): Promise<{
    wallet: AgentWallet;
    provision: { state: string; awaiting: 'owner' | 'agent_signature' | null };
  }>;
  me(token: string): Promise<{ did: string; wallet: AgentWallet | null }>;
}

export interface AgentKeyFile {
  name: string;
  mediaType: 'application/json';
  /** Consume during delivery. This buffer is erased when delivery settles. */
  bytes: Uint8Array;
}

export interface CreateAgentOptions {
  owner: AgentCreationOwnerClient;
  agent: AgentCreationClient;
  ownerUserId: string;
  label: string;
  nowSeconds?: () => number;
}

export type AgentCreationStage = 'key' | 'challenge' | 'verify' | 'provision' | 'me' | 'claim' | 'delivery';

export class AgentCreationError extends Error {
  constructor(public readonly stage: AgentCreationStage, public readonly did: string | null) {
    super(`Agent creation failed at ${stage}`);
    this.name = 'AgentCreationError';
  }
}

function claimDigest(did: string, ownerUserId: string, expires: bigint): Uint8Array {
  const encoder = new TextEncoder();
  const prefixed = (value: string) => {
    const bytes = encoder.encode(value);
    const length = new Uint8Array(4);
    new DataView(length.buffer).setUint32(0, bytes.length);
    return concatBytes(length, bytes);
  };
  const expiry = new Uint8Array(8);
  new DataView(expiry.buffer).setBigUint64(0, expires);
  return sha256(concatBytes(encoder.encode('PXW:AGENT-CLAIM:v1'), prefixed(did), prefixed(ownerUserId), expiry));
}

function keyFile(did: string, publicKey: string, seed: Uint8Array): AgentKeyFile {
  const encoder = new TextEncoder();
  const prefix = encoder.encode(JSON.stringify({ version: 1, algorithm: 'ed25519', did, public_key: publicKey }).slice(0, -1) + ',"private_key":"');
  const suffix = encoder.encode('"}\n');
  const bytes = new Uint8Array(prefix.length + seed.length * 2 + suffix.length);
  bytes.set(prefix);
  const hex = '0123456789abcdef';
  for (let i = 0; i < seed.length; i++) {
    bytes[prefix.length + i * 2] = hex.charCodeAt(seed[i]! >> 4);
    bytes[prefix.length + i * 2 + 1] = hex.charCodeAt(seed[i]! & 15);
  }
  bytes.set(suffix, prefix.length + seed.length * 2);
  return { name: `agent-${publicKey.slice(0, 16)}.json`, mediaType: 'application/json', bytes };
}

/** A plan can run once; only the delivery callback sees the key file. */
export function createAgentPlan(options: CreateAgentOptions) {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(options.label)) {
    throw new AgentValidationError('label', 'use 1 to 128 letters, digits, underscores or hyphens');
  }
  if (!options.ownerUserId.trim()) throw new AgentValidationError('ownerUserId', 'required');
  const { owner, agent, ownerUserId, label, nowSeconds = () => Math.floor(Date.now() / 1000) } = options;
  let used = false;
  return {
    async run(deliverKeyFile: (file: AgentKeyFile) => void | Promise<void>) {
      if (used) throw new Error('Agent creation plan has already been used');
      used = true;
      let seed: Uint8Array | undefined;
      let file: AgentKeyFile | undefined;
      let did: string | null = null;
      let stage: AgentCreationStage = 'key';
      try {
        seed = ed25519.utils.randomSecretKey();
        const publicKey = bytesToHex(ed25519.getPublicKey(seed));
        did = `did:matrix:${label}:${publicKey.slice(0, 16)}`;
        stage = 'challenge';
        const challenge = await agent.challenge({ did });
        if (challenge.did !== did || challenge.message !== `paxeer-agent-auth:${did}:${challenge.nonce}` ||
            !challenge.nonce || challenge.expires_in <= 0) throw new Error('Invalid challenge');
        stage = 'verify';
        const session = await agent.verify({
          did, public_key: publicKey, nonce: challenge.nonce,
          signature: bytesToHex(ed25519.sign(new TextEncoder().encode(challenge.message), seed)),
        });
        if (session.did !== did || !session.token || session.is_frozen) throw new Error('Invalid agent session');
        stage = 'provision';
        const provisioned = await agent.provision({}, { privateKey: seed, keyId: did });
        if (provisioned.provision.state === 'refused') throw new Error('Provisioning refused');
        assertAgentAddress(provisioned.wallet.address);
        stage = 'me';
        const me = await agent.me(session.token);
        if (me.did !== did || !me.wallet || me.wallet.id !== provisioned.wallet.id ||
            me.wallet.address.toLowerCase() !== provisioned.wallet.address.toLowerCase()) {
          throw new Error('Provisioned wallet does not match the agent');
        }
        stage = 'claim';
        const now = nowSeconds();
        if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid claim clock');
        const expires = BigInt(now) + 60n;
        const claimed = await owner.claim(did, {
          expires: expires.toString(),
          signature: bytesToHex(ed25519.sign(claimDigest(did, ownerUserId, expires), seed)),
        });
        if (claimed.did !== did || claimed.owner_user_id !== ownerUserId) throw new Error('Claim owner mismatch');
        stage = 'delivery';
        file = keyFile(did, publicKey, seed);
        seed.fill(0);
        await deliverKeyFile(file);
        return { did, ownerUserId, wallet: { ...me.wallet }, provision: { ...provisioned.provision } };
      } catch {
        throw new AgentCreationError(stage, did);
      } finally {
        seed?.fill(0);
        file?.bytes.fill(0);
      }
    },
  };
}
