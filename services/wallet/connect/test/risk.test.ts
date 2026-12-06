import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { stat } from 'node:fs/promises';
import { domainToASCII } from 'node:url';
import { encodeErrorResult, encodeFunctionData, parseAbi } from 'viem';
import { Pool } from 'pg';
import { readConfig } from '../src/config.js';
import { createRiskAssessor, type RiskInput } from '../src/risk/index.js';
import { isBlocklisted } from '../src/risk/domains.js';
import { KNOWN_DAPP_ORIGINS, lookalikeOf } from '../src/risk/lookalike.js';
import { simulateTransaction } from '../src/risk/simulate.js';
import { RequestPipeline } from '../src/pipeline/requests.js';
import { ConnectStore, type Proposal, type RequestItem } from '../src/db/store.js';
import { createUnavailableWalletConnectAdapter, type RelayProposal, type RelaySession } from '../src/walletconnect/index.js';
import phishingList from '../src/risk/phishing-list.json' with { type: 'json' };

const owner = '0x1111111111111111111111111111111111111111';
const token = '0x2222222222222222222222222222222222222222';
const recipient = '0x3333333333333333333333333333333333333333';
const maximum = (1n << 256n) - 1n;
const zero32 = `0x${'0'.repeat(64)}` as const;
const abi = parseAbi([
  'struct PermitDetails { address token; uint160 amount; uint48 expiration; uint48 nonce; }',
  'struct PermitSingle { PermitDetails details; address spender; uint256 sigDeadline; }',
  'struct PermitBatch { PermitDetails[] details; address spender; uint256 sigDeadline; }',
  'function approve(address spender, uint256 amount)',
  'function approve(address token, address spender, uint160 amount, uint48 expiration)',
  'function setApprovalForAll(address operator, bool approved)',
  'function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
  'function permit(address holder, address spender, uint256 nonce, uint256 expiry, bool allowed, uint8 v, bytes32 r, bytes32 s)',
  'function permit(address owner, PermitSingle permitSingle, bytes signature)',
  'function permit(address owner, PermitBatch permitBatch, bytes signature)',
  'function permit(address spender, uint256 tokenId, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
  'function permit(address spender, uint256 tokenId, uint256 deadline, bytes signature)',
  'function transfer(address to, uint256 amount)',
  'function transferFrom(address from, address to, uint256 amount)',
  'function safeTransferFrom(address from, address to, uint256 tokenId)',
  'function safeTransferFrom(address from, address to, uint256 tokenId, bytes data)',
  'function safeTransferFrom(address from, address to, uint256 id, uint256 amount, bytes data)',
  'function safeBatchTransferFrom(address from, address to, uint256[] ids, uint256[] amounts, bytes data)',
]);
const base: RiskInput = { origin: 'https://evoswap.app', origin_status: 'unverified', owner, chain_id: 125 };
type RpcCall = { jsonrpc: string; id: number; method: string; params: unknown[] };
let server: Server;
let rpcUrl: string;
let calls: RpcCall[];
let stallBody: boolean;
let reply: (call: RpcCall) => { result?: unknown; error?: unknown } | undefined;
let assessor: ReturnType<typeof createRiskAssessor>;

beforeEach(async () => {
  calls = [];
  stallBody = false;
  reply = call => ({ result: call.method === 'eth_chainId' ? '0x7d' : call.method === 'eth_estimateGas' ? '0x5208' : '0x' });
  server = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const call = JSON.parse(body) as RpcCall;
    calls.push(call);
    const result = reply(call);
    if (result === undefined) return;
    response.writeHead(200, { 'content-type': 'application/json' });
    if (stallBody && call.method === 'eth_call') { response.write('{'); return; }
    response.end(JSON.stringify({ jsonrpc: '2.0', id: call.id, ...result }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('RPC listener has no port.');
  rpcUrl = `http://127.0.0.1:${address.port}`;
  assessor = createRiskAssessor(readConfig({ CONNECT_RISK_RPC_URL: rpcUrl }));
});

afterEach(async () => {
  const closed = new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  server.closeAllConnections();
  await closed;
});

function transaction(data = '0x', extra: Record<string, unknown> = {}) {
  return assessor.assess({ ...base, method: 'eth_sendTransaction', params: [{ from: owner, to: token, data, ...extra }] });
}

describe('origin assessment', () => {
  it('vendors the public list with provenance within the file size budget', async () => {
    expect(phishingList.source).toBe('https://raw.githubusercontent.com/MyEtherWallet/ethereum-lists/master/src/urls/urls-darklist.json');
    expect(phishingList.source_sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(phishingList.domains.length).toBeGreaterThan(1000);
    expect(new Set(phishingList.domains).size).toBe(phishingList.domains.length);
    expect((await stat(new URL('../src/risk/phishing-list.json', import.meta.url))).size).toBeLessThan(2_000_000);
    expect(isBlocklisted('https://twitter.com')).toBe(false);
  });

  it.each(['https://web3nodes.network', 'https://SUB.WEB3NODES.NETWORK.:443/path', 'https://xn--myetherwllet-0cb.com'])
    ('blocks the host and its subdomains before any RPC work: %s', async origin => {
      expect(await assessor.assess({ ...base, origin, method: 'eth_sendTransaction', params: [{ to: token }] }))
        .toEqual({ risk: ['blocklisted'] });
      expect(calls).toEqual([]);
    });

  it.each(['https://notweb3nodes.network', 'https://web3nodes.network.safe.example', 'https://safe.example/?web3nodes.network'])
    ('does not use substring matching for the blocklist: %s', origin => {
      expect(isBlocklisted(origin)).toBe(false);
    });

  it.each(['https://evoswapp.app', 'https://ev0swap.app', 'https://evoswap.com', 'https://evoswap.app.evil.example',
    `https://${domainToASCII('ev\u043eswap.app')}`, 'https://ev\u043eswap.app'])
    ('flags edit distance, deceptive subdomains and Unicode lookalikes: %s', async origin => {
      expect(await assessor.assess({ ...base, origin })).toEqual({ risk: ['lookalike_of'], lookalike_of: 'https://evoswap.app' });
      expect(calls).toEqual([]);
    });

  it.each(KNOWN_DAPP_ORIGINS)('does not flag the known origin %s', origin => {
    expect(lookalikeOf(origin)).toBeUndefined();
  });

  it.each(['verified', 'attested', 'unverified'] as const)('assesses %s origins without inventing domain age', async origin_status => {
    expect(await assessor.assess({ ...base, origin_status, origin: 'https://ordinary.example' })).toEqual({ risk: [] });
    expect(await assessor.assess({ ...base, origin_status, origin: 'https://ev0swap.app' }))
      .toEqual({ risk: ['lookalike_of'], lookalike_of: 'https://evoswap.app' });
  });

  it('refuses invalid origins instead of returning a clean assessment', async () => {
    await expect(assessor.assess({ ...base, origin: 'javascript:alert(1)' })).rejects.toMatchObject({ code: 'risk_unavailable' });
    expect(calls).toEqual([]);
  });

  it('uses the named RPC setting and remains unavailable without a valid endpoint', async () => {
    expect(assessor.available).toBe(true);
    for (const setting of [undefined, 'not a URL', 'file:///rpc']) {
      const unavailable = createRiskAssessor(readConfig({ CONNECT_RISK_RPC_URL: setting }));
      expect(unavailable.available).toBe(false);
      await expect(unavailable.assess(base)).rejects.toMatchObject({ code: 'risk_unavailable' });
    }
  });
});

describe('request flags', () => {
  it.each([0n, 123n, maximum])('assesses approval amount %s', async amount => {
    const result = await transaction(encodeFunctionData({ abi, functionName: 'approve', args: [recipient, amount] }));
    expect(result.risk).toEqual(amount === maximum ? ['unlimited_approval'] : []);
    expect(result.simulation).toEqual({ ok: true, gas: '21000' });
  });

  it.each([false, true])('flags setApprovalForAll only when granting access: %s', async approved => {
    const result = await transaction(encodeFunctionData({ abi, functionName: 'setApprovalForAll', args: [recipient, approved] }));
    expect(result.risk).toEqual(approved ? ['set_approval_for_all'] : []);
  });

  it.each([1n, maximum])('flags EIP-2612 calldata permits and their allowance: %s', async value => {
    const data = encodeFunctionData({ abi, functionName: 'permit', args: [owner, recipient, value, 1000n, 27, zero32, zero32] });
    expect((await transaction(data)).risk).toEqual(value === maximum ? ['permit', 'unlimited_approval'] : ['permit']);
  });

  it.each([false, true])('flags DAI calldata permits and unlimited access: %s', async allowed => {
    const data = encodeFunctionData({ abi, functionName: 'permit', args: [owner, recipient, 0n, 1000n, allowed, 27, zero32, zero32] });
    expect((await transaction(data)).risk).toEqual(allowed ? ['permit', 'unlimited_approval'] : ['permit']);
  });

  it('assesses Permit2 approvals, single permits and batch permits', async () => {
    const amount = (1n << 160n) - 1n;
    const details = { token, amount, expiration: 1000, nonce: 0 };
    const approval = encodeFunctionData({ abi, functionName: 'approve', args: [token, recipient, amount, 1000] });
    expect((await transaction(approval)).risk).toEqual(['unlimited_approval']);
    for (const permit of [
      encodeFunctionData({ abi, functionName: 'permit', args: [owner, { details, spender: recipient, sigDeadline: 1000n }, '0x11'] }),
      encodeFunctionData({ abi, functionName: 'permit', args: [owner, { details: [details], spender: recipient, sigDeadline: 1000n }, '0x11'] }),
    ]) expect((await transaction(permit)).risk).toEqual(['permit', 'unlimited_approval']);
  });

  it('flags an NFT permit without interpreting its token ID as an unlimited allowance', async () => {
    const data = encodeFunctionData({ abi, functionName: 'permit', args: [recipient, maximum, 1000n, 27, zero32, zero32] });
    expect((await transaction(data)).risk).toEqual(['permit']);
  });

  it.each([1n, (1n << 160n) - 1n, maximum])('flags an ERC-4494 permit for token %s and simulates it', async tokenId => {
    const data = encodeFunctionData({ abi, functionName: 'permit',
      args: [recipient, tokenId, 1000n, `0x${'11'.repeat(65)}`] });
    expect(await transaction(data)).toEqual({ risk: ['permit'], simulation: { ok: true, gas: '21000' } });
    for (const method of ['eth_call', 'eth_estimateGas']) {
      expect(calls.find(call => call.method === method)?.params)
        .toEqual([{ from: owner, to: token, data }, 'latest']);
    }
  });

  it.each([
    ['Permit', { value: '1' }, ['permit']],
    ['Permit', { value: maximum.toString() }, ['permit', 'unlimited_approval']],
    ['Permit', { allowed: true }, ['permit', 'unlimited_approval']],
    ['PermitSingle', { details: { amount: ((1n << 160n) - 1n).toString() } }, ['permit', 'unlimited_approval']],
    ['PermitBatch', { details: [{ amount: '1' }, { amount: maximum.toString() }] }, ['permit', 'unlimited_approval']],
    ['PermitTransferFrom', { permitted: { amount: '2' } }, ['permit']],
    ['Order', { amount: maximum.toString() }, []],
  ])('assesses typed %s', async (primaryType, message, expected) => {
    const typed = { primaryType, message, types: {}, domain: {} };
    for (const data of [typed, JSON.stringify(typed)]) {
      const result = await assessor.assess({ ...base, method: 'eth_signTypedData_v4', params: [owner, data] });
      expect(result).toEqual({ risk: expected });
    }
    expect(calls).toEqual([]);
  });

  it('does not treat a signed text mentioning permits as a typed permit', async () => {
    expect(await assessor.assess({ ...base, method: 'personal_sign', params: ['permit unlimited', owner] })).toEqual({ risk: [] });
  });

  it.each([
    encodeFunctionData({ abi, functionName: 'transfer', args: [recipient, 1n] }),
    encodeFunctionData({ abi, functionName: 'transferFrom', args: [owner, recipient, 1n] }),
    encodeFunctionData({ abi, functionName: 'safeTransferFrom', args: [owner, recipient, 1n] }),
    encodeFunctionData({ abi, functionName: 'safeTransferFrom', args: [owner, recipient, 1n, '0x'] }),
    encodeFunctionData({ abi, functionName: 'safeTransferFrom', args: [owner, recipient, 1n, 1n, '0x'] }),
    encodeFunctionData({ abi, functionName: 'safeBatchTransferFrom', args: [owner, recipient, [1n], [1n], '0x'] }),
  ])('checks the actual token recipient for deployed code: %s', async data => {
    const normal = reply;
    reply = call => call.method === 'eth_getCode' ? { result: '0x6000' } : normal(call);
    expect((await transaction(data)).risk).toEqual(['contract_transfer']);
    expect(calls.filter(call => call.method === 'eth_getCode').map(call => call.params)).toEqual([[recipient, 'latest']]);
  });

  it('checks native transfers and does not flag an ordinary contract call as a transfer', async () => {
    const normal = reply;
    reply = call => call.method === 'eth_getCode' ? { result: '0x00' } : normal(call);
    expect((await transaction('0x', { to: recipient, value: '1' })).risk).toEqual(['contract_transfer']);
    expect((await transaction('0x12345678')).risk).toEqual([]);
    expect(calls.filter(call => call.method === 'eth_getCode')).toHaveLength(1);
  });

  it('does not flag transfers to an account without code', async () => {
    expect((await transaction('0x', { value: '0x1' })).risk).toEqual([]);
    expect((await transaction(encodeFunctionData({ abi, functionName: 'transfer', args: [recipient, 1n] }))).risk).toEqual([]);
  });
});

describe('transaction simulation', () => {
  it('calls and estimates the same transaction on the configured chain without signing or sending', async () => {
    const tx = { from: owner, to: token, data: '0x12345678', value: '0x1', gas: '0x10000' };
    const result = await assessor.assess({ ...base, method: 'eth_sendTransaction', params: [tx] });
    expect(result).toEqual({ risk: [], simulation: { ok: true, gas: '21000' } });
    expect(calls.map(call => call.method).sort()).toEqual(['eth_call', 'eth_chainId', 'eth_estimateGas', 'eth_getCode']);
    for (const method of ['eth_call', 'eth_estimateGas']) {
      expect(calls.find(call => call.method === method)?.params).toEqual([tx, 'latest']);
    }
  });

  it.each(['eth_call', 'eth_estimateGas'])('reports a revert from %s with its decoded reason', async method => {
    const normal = reply;
    reply = call => call.method === method ? { error: { code: 3, message: 'execution reverted',
      data: encodeErrorResult({ abi: parseAbi(['error Error(string)']), errorName: 'Error', args: ['Allowance exceeded'] }) } } : normal(call);
    const result = await transaction();
    expect(result.risk).toEqual(['simulation_failed']);
    expect(result.simulation).toEqual({ ok: false, gas: method === 'eth_call' ? '21000' : '0',
      revert_reason: 'Transaction reverted: Allowance exceeded' });
    expect(calls.some(call => call.method === 'eth_call')).toBe(true);
    expect(calls.some(call => call.method === 'eth_estimateGas')).toBe(true);
  });

  it('returns a failed simulation within the RPC deadline', async () => {
    const normal = reply;
    reply = call => call.method === 'eth_call' ? undefined : normal(call);
    const started = Date.now();
    const result = await transaction();
    expect(result).toEqual({ risk: ['simulation_failed'],
      simulation: { ok: false, gas: '21000', revert_reason: 'RPC request timed out.' } });
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('applies the deadline to the chain check', async () => {
    reply = () => undefined;
    const result = await simulateTransaction({ to: token }, { rpcUrl, owner, chainId: 125, timeoutMs: 40 });
    expect(result.simulation).toEqual({ ok: false, gas: '0', revert_reason: 'RPC request timed out.' });
  });

  it('applies the deadline while reading an RPC response body', async () => {
    stallBody = true;
    const result = await simulateTransaction({ to: token }, { rpcUrl, owner, chainId: 125, timeoutMs: 100 });
    expect(result.simulation).toEqual({ ok: false, gas: '21000', revert_reason: 'RPC request timed out.' });
  });

  it.each(['eth_call', 'eth_estimateGas', 'eth_getCode'])('does not report a malformed %s result as success', async method => {
    const normal = reply;
    reply = call => call.method === method ? { result: null } : normal(call);
    const result = await transaction('0x', { value: '1' });
    expect(result.risk).toEqual(['simulation_failed']);
    expect(result.simulation?.ok).toBe(false);
  });

  it('rejects a mismatched chain before evaluating a transaction', async () => {
    reply = () => ({ result: '0x1' });
    expect((await transaction()).simulation).toEqual({ ok: false, gas: '0', revert_reason: 'RPC chain does not match the requested chain.' });
    expect(calls.map(call => call.method)).toEqual(['eth_chainId']);
    expect((await assessor.assess({ ...base, chain_id: 1, method: 'eth_sendTransaction', params: [{ to: token }] })).risk)
      .toEqual(['simulation_failed']);
    expect(calls).toHaveLength(1);
  });

  it.each([[], [null], [{ from: recipient, to: token }], [{ to: 'invalid' }], [{ to: token, value: '-1' }],
    [{ to: token, data: '0xz' }], [{ to: token, data: '0x', input: '0x11' }], [{ to: token, chainId: '0x1' }]])
    ('includes a failed simulation for malformed transaction params %j', async params => {
      const result = await assessor.assess({ ...base, method: 'eth_sendTransaction', params });
      expect(result).toEqual({ risk: ['simulation_failed'], simulation: { ok: false, gas: '0', revert_reason: 'Invalid transaction parameters.' } });
      expect(calls).toEqual([]);
    });
});

describe('broker risk integration', () => {
  class LocalStore extends ConnectStore {
    proposals: Proposal[] = [];
    requests: RequestItem[] = [];
    pageOrigin: string | null = null;
    currentSession?: RelaySession;
    override async getPairing() { return { owner, origin: this.pageOrigin }; }
    override async addProposal(_owner: string, proposal: Proposal) { this.proposals.push(proposal); }
    override async session() { return this.currentSession ? { owner, data: this.currentSession } : undefined; }
    override async addRequest(_owner: string, request: RequestItem) { this.requests.push(request); return true; }
  }
  const proposal = (origin: string): RelayProposal => ({ id: 'proposal', pairing_id: 'pairing',
    origin, origin_status: 'attested', peer: { name: 'dApp', url: origin, icons: [] }, chains: ['eip155:125'],
    methods: ['eth_sendTransaction'], events: [], expires_at: new Date(Date.now() + 300_000).toISOString() });

  it('refuses a blocklisted proposal before it can be stored or shown', async () => {
    const store = new LocalStore(new Pool());
    const relay = { ...createUnavailableWalletConnectAdapter(), reject: vi.fn(async () => {}) };
    const log = { warn: vi.fn() };
    const pipeline = new RequestPipeline(store, relay, assessor, log);
    await pipeline.receive({ type: 'proposal', proposal: proposal('https://web3nodes.network') });
    expect(relay.reject).toHaveBeenCalledExactlyOnceWith('proposal', 'Origin is blocklisted.');
    expect(store.proposals).toEqual([]);
    expect(store.requests).toEqual([]);
    expect(log.warn).toHaveBeenCalledOnce();
    expect(calls).toEqual([]);
    await store.close();
  });

  it('carries the browser origin, origin status, flags and transaction simulation through the pipeline', async () => {
    const store = new LocalStore(new Pool());
    const pipeline = new RequestPipeline(store, createUnavailableWalletConnectAdapter(), assessor, { warn: vi.fn() });
    store.pageOrigin = 'https://ev0swap.app';
    await pipeline.receive({ type: 'proposal', proposal: proposal('https://ordinary.example') });
    expect(store.proposals[0]).toMatchObject({ origin: store.pageOrigin, origin_status: 'verified',
      risk: ['lookalike_of'], lookalike_of: 'https://evoswap.app' });
    store.currentSession = { ...store.proposals[0]!, topic: 'session', accounts: [`eip155:125:${owner}`],
      created_at: new Date().toISOString(), last_used_at: new Date().toISOString() };
    await pipeline.request({ id: 'request', topic: 'session', method: 'eth_sendTransaction', chain_id: 125,
      expires_at: new Date(Date.now() + 300_000).toISOString(),
      params: [{ to: token, data: encodeFunctionData({ abi, functionName: 'approve', args: [recipient, maximum] }) }] });
    expect(store.requests[0]).toMatchObject({ origin: store.pageOrigin, origin_status: 'verified',
      risk: ['lookalike_of', 'unlimited_approval'], simulation: { ok: true, gas: '21000' } });
    expect(store.requests[0]?.risk).not.toContain('new_domain');
    await store.close();
  });
});
