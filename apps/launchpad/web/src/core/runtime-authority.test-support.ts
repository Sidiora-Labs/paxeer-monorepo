// Builds /v2/network/authority envelopes for the reviewed chain125 deployment and
// serves them through a stand-in for fetch, so the provider's refresh schedule can be
// driven with fake timers. Nothing here opens a connection.
import { createHash } from 'node:crypto';
import { getAddress } from 'viem';
import { vi } from 'vitest';
import { CORE_DEPLOYMENT } from './network/deployment';

/**
 * Answers SHA-256 digests without the platform's worker pool. A real `crypto.subtle.digest`
 * settles on another thread, so how many event-loop turns a refresh needs depends on how
 * busy the machine is; computed inline, a refresh driven by fake timers settles in a fixed
 * number of turns. The values are the same SHA-256 digests. Undone by `vi.restoreAllMocks()`.
 */
export function inlineDigests() {
  return vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (algorithm: AlgorithmIdentifier, data: BufferSource) => {
    const name = typeof algorithm === 'string' ? algorithm : algorithm.name;
    if (name.toUpperCase() !== 'SHA-256') throw new TypeError(`unexpected digest ${name}`);
    const bytes = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
    const digest = createHash('sha256').update(bytes).digest();
    return digest.buffer.slice(digest.byteOffset, digest.byteOffset + digest.byteLength) as ArrayBuffer;
  });
}

const roleFields = {
  EventEmitter: 'eventEmitter', ProtocolConfig: 'protocolConfig', Router: 'router', Quoter: 'quoter',
  SidioraFactory: 'factory', PoolRegistry: 'poolRegistry', FeeAccumulator: 'feeAccumulator', SidioraNFT: 'nft',
  FeesRouter: 'feesRouter', OpticalRegistry: 'opticalRegistry', PoolBeacon: 'poolBeacon', USDL: 'usdl',
} as const;
const zero = '0x0000000000000000000000000000000000000000';
const blockHash = `0x${'4'.repeat(64)}`;

function goJSON(value: unknown): string {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
}
async function sha(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(goJSON(value));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export interface AuthorityEnvelopeOptions {
  /** Changes the revision content (and so revisionSha256). */
  deploymentVersion?: string;
  /** Remaining life of the attestation when it is served, in milliseconds. */
  lifeMs?: number;
  /** An ineligible activation is a refusal, not an outage. */
  eligible?: boolean;
}

/** The time-independent part of an envelope; hashes are computed once per content. */
async function authorityContent(deploymentVersion: string) {
  const addresses = Object.fromEntries((Object.keys(roleFields) as (keyof typeof roleFields)[])
    .map(role => [role, getAddress(CORE_DEPLOYMENT[roleFields[role]])] as const)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  const manifestHash = 'a'.repeat(64);
  const network = {
    schemaVersion: 1, deploymentVersion, manifestHash, sourceManifestSha256: CORE_DEPLOYMENT.manifestSha256, chainId: 125,
    publicRPC: 'https://rpc.authority.invalid', explorerBase: 'https://explorer.authority.invalid',
    native: { symbol: 'PAX', decimals: 18 }, settlement: { symbol: 'USDL', decimals: 6 }, addresses, creationFeeRaw: '1000000',
  };
  const revisionBody = {
    schemaVersion: 2, deploymentVersion, manifestSha256: manifestHash, capabilitySha256: 'b'.repeat(64),
    contractSupportSha256: 'c'.repeat(64), serialInterfaceSha256: 'd'.repeat(64),
  };
  const revision = { ...revisionBody, revisionSha256: await sha({ ...revisionBody, revisionSha256: '' }) };
  const identities = Object.fromEntries((Object.keys(roleFields) as (keyof typeof roleFields)[]).map(role => {
    const expected = CORE_DEPLOYMENT.roleIdentity[roleFields[role]];
    return [role, {
      role, address: addresses[role], runtimeHash: expected.runtimeHash, verified: true,
      ...('implementationAddress' in expected ? { implementationAddress: expected.implementationAddress, implementationHash: expected.implementationHash } : {}),
    }];
  }));
  return { network, revision, identities, networkSha256: await sha(network) };
}

export async function authorityEnvelope({ deploymentVersion = 'authority-lifetime-v1', lifeMs = 20_000, eligible = true }: AuthorityEnvelopeOptions = {}, now = Date.now()) {
  const { network, revision, identities, networkSha256 } = await authorityContent(deploymentVersion);
  const observedAt = new Date(now - (60_000 - lifeMs)).toISOString();
  return {
    schemaVersion: 2,
    serialExport: { schemaVersion: 2, revision, network, networkSha256 },
    attestation: {
      manifestHash: network.manifestHash, deploymentVersion, blockHash, blockNumber: 100, observedAt, blockTime: observedAt,
      identities, actualOwner: getAddress(CORE_DEPLOYMENT.treasury), pendingOwner: zero, creationFeeRaw: '1000000',
      settlementAddress: network.addresses.USDL, usdlDecimals: 6, eligible,
    },
    committedHead: { number: '100', hash: blockHash },
  };
}

/** One scripted answer of the authority endpoint. */
export type AuthorityAnswer =
  | { kind: 'authority'; options?: AuthorityEnvelopeOptions }
  | { kind: 'network-error' }
  | { kind: 'status'; status: number };

/**
 * A stand-in for fetch that answers /v2/network/authority. `next` decides each answer;
 * `calls` records the (fake) clock of every request.
 */
export function authorityServer(next: (call: number) => AuthorityAnswer = () => ({ kind: 'authority' })) {
  const calls: number[] = [];
  const fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.pathname !== '/v2/network/authority') throw new TypeError(`unexpected request ${url.pathname}`);
    calls.push(Date.now());
    const answer = next(calls.length);
    if (answer.kind === 'network-error') throw new TypeError('fetch failed');
    if (answer.kind === 'status') return new Response('{}', { status: answer.status, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify(await authorityEnvelope(answer.options)), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { fetch: fetch as typeof globalThis.fetch, calls };
}
