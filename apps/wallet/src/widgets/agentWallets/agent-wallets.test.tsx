// @vitest-environment jsdom
import { act, useLayoutEffect, useState } from 'react';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ed25519 } from '@noble/curves/ed25519.js';
import { hexToBytes } from '@noble/hashes/utils.js';
import {
  AgentClient,
  OwnerClient,
  agentClaimDigest,
  buildClaim,
  type OwnedAgent,
} from '@sidioralabs/paxeer-wallet';
import type { AgentKeyFile } from '@sidioralabs/paxeer-wallet-core/agents';
import { mount, type Mounted } from '@/account/test/render';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { SUPPORTED_LOCALES } from '@/lib/locale';
import { AGENT_WALLETS_MESSAGES } from '@/lib/locale/agent-wallets-messages';
import { initBlockscout } from '@/lib/data';
import { IdentitySession } from '@/wallet/identity';
import { WalletProvider, useWallet, type WalletContextValue } from '@/wallet/WalletProvider';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import { AgentWalletsWidget, type AgentWalletRuntime } from './AgentWalletsWidget';
import { AgentDetail, quoteAgentRevokeSweep } from './AgentDetail';
import { CreateAgent, downloadAgentKey } from './CreateAgent';
import { ClaimAgent, parseAgentClaim } from './ClaimAgent';

// ABI codecs and Web Crypto must share a byte-array realm from module initialization onward.
const byteTypes = vi.hoisted(() => {
  const bytes = structuredClone(new Uint8Array());
  const types = { Uint8Array: bytes.constructor, ArrayBuffer: bytes.buffer.constructor };
  vi.stubGlobal('Uint8Array', types.Uint8Array);
  vi.stubGlobal('ArrayBuffer', types.ArrayBuffer);
  return types;
});
const camera = vi.hoisted(() => ({ read: null as null | ((text: string) => void), stops: 0 }));
vi.mock('html5-qrcode', () => ({
  Html5Qrcode: class {
    isScanning = false;
    async start(_camera: unknown, _options: unknown, read: (text: string) => void) {
      this.isScanning = true;
      camera.read = read;
    }
    async stop() {
      this.isScanning = false;
      camera.stops++;
    }
    clear() {}
  },
}));

const DID = 'did:matrix:trader:0123456789abcdef';
const OWNER = '0x1111111111111111111111111111111111111111' as const;
const AGENT = '0x2222222222222222222222222222222222222222' as const;
const TOKEN = '0x3333333333333333333333333333333333333333' as const;
const HASH = `0x${'a'.repeat(64)}`;
const USER = 'owner-user';
const NATIVE_BALANCE = 9007199254740993123n;
const TOKEN_GAS = 45000n;
const NATIVE_GAS = 21000n;
const BASE_FEE = 10n;
const TIP = 2n;
const NATIVE_RESERVE = ((NATIVE_GAS * 120n) / 100n) * (2n * BASE_FEE + TIP);
const TOKEN_FEE = TOKEN_GAS * (BASE_FEE + TIP);
const NATIVE_SWEEP = (NATIVE_BALANCE - TOKEN_FEE - NATIVE_RESERVE).toString();
let server: Server;
let view: Mounted | undefined;
let runtime: AgentWalletRuntime;
let detail: OwnedAgent;
let calls: { method: string; path: string; body: Record<string, unknown> }[];
let failFreeze: boolean;
let failSweep: boolean;
let failDetail: boolean;
let invalidateAfter: string | null;
let valid: boolean;
let publicKey: string;
let createdDid: string;
let apiUrl: string;
let accessToken: string;
let sessionUserId: string;
let walletContext: WalletContextValue | null;
let authorizations: (string | undefined)[];
let nativeBalance: bigint;
let rejectSweep: boolean;
let failQuote: boolean;
let receiptPending: boolean;

function identitySession() {
  return {
    access_token: accessToken,
    refresh_token: 'owner-refresh',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: {
      id: sessionUserId,
      email: 'owner@example.test',
      aud: 'authenticated',
      role: 'authenticated',
      app_metadata: { provider: 'email' },
      user_metadata: {},
      created_at: '2026-01-01T00:00:00Z',
    },
  };
}

function WalletProbe() {
  const wallet = useWallet();
  useLayoutEffect(() => {
    walletContext = wallet;
  });
  return null;
}

beforeEach(async () => {
  vi.stubGlobal('Uint8Array', byteTypes.Uint8Array);
  vi.stubGlobal('ArrayBuffer', byteTypes.ArrayBuffer);
  vi.stubGlobal('crypto', webcrypto);
  localStorage.clear();
  camera.read = null;
  camera.stops = 0;
  calls = [];
  failFreeze = false;
  failSweep = false;
  failDetail = false;
  invalidateAfter = null;
  valid = true;
  publicKey = '';
  createdDid = '';
  accessToken = 'owner-session';
  sessionUserId = USER;
  walletContext = null;
  authorizations = [];
  nativeBalance = NATIVE_BALANCE;
  rejectSweep = false;
  failQuote = false;
  receiptPending = false;
  detail = {
    did: DID,
    label: 'Trader',
    is_frozen: false,
    owner_user_id: USER,
    created_at: '2026-01-01T00:00:00Z',
    last_seen_at: null,
    wallet: { id: 'wallet-1', address: AGENT, native_wei: '9007199254740993123' },
    policy: {
      mode: 'trade_only',
      max_tx_value_wei: '25',
      max_daily_value_wei: '50',
      max_approve_wei: '75',
      rate_limit_per_min: 10,
      daily_reset_utc_hour: 0,
      allow_native_transfer: false,
      withdrawal_allowlist_only: true,
    },
    rules: [
      {
        id: '1',
        effect: 'allow',
        subject: 'address',
        value: OWNER,
        max_value_wei: null,
        note: 'Owner',
      },
    ],
    budgets: [
      {
        id: '2',
        target_contract: null,
        token: null,
        cap_wei: '100',
        spent_wei: '10',
        remaining_wei: '90',
        expires_at: '2027-01-01T00:00:00Z',
      },
    ],
  };
  server = createServer(async (request, response) => {
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const raw = Buffer.concat(chunks).toString();
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      const path = decodeURIComponent(new URL(request.url!, 'http://localhost').pathname);
      const method = request.method!;
      calls.push({ method, path, body });
      const send = (payload: unknown, status = 200) => {
        response.writeHead(status, {
          'content-type': 'application/json',
          'x-wallet-chain-id': '125',
        });
        response.end(JSON.stringify(payload));
      };
      if (path === '/rpc') {
        const params = body.params as unknown[];
        const hex = (value: bigint) => `0x${value.toString(16)}`;
        let result: unknown;
        switch (body.method) {
          case 'eth_chainId':
            result = '0x7d';
            break;
          case 'eth_getBalance':
            result = hex(nativeBalance);
            break;
          case 'eth_getBlockByNumber':
            result = { baseFeePerGas: hex(BASE_FEE) };
            break;
          case 'eth_maxPriorityFeePerGas':
            result = hex(TIP);
            break;
          case 'eth_estimateGas': {
            if (failQuote)
              return send({
                jsonrpc: '2.0',
                id: body.id,
                error: { code: -32000, message: 'Estimate unavailable' },
              });
            const tx = params[0] as { to: string };
            result = hex(tx.to === TOKEN ? TOKEN_GAS : NATIVE_GAS);
            break;
          }
          case 'eth_getTransactionReceipt':
            result = receiptPending ? null : { status: '0x1', from: AGENT };
            break;
          default:
            throw new Error('Unexpected RPC method');
        }
        return send({ jsonrpc: '2.0', id: body.id, result });
      }
      if (path.startsWith('/v1/agents') || path.startsWith('/v1/wallet')) {
        authorizations.push(request.headers.authorization);
        if (request.headers.authorization !== `Bearer ${accessToken}`)
          return send({ error: 'unauthorized' }, 401);
      }
      if (path === '/auth/v1/otp') return send({});
      if (path === '/auth/v1/verify') {
        if (body.email !== 'owner@example.test' || body.token !== '593827' || body.type !== 'email')
          return send({ error_code: 'otp_expired', msg: 'Code expired' }, 403);
        return send(identitySession());
      }
      if (path === '/auth/v1/token') {
        if (body.refresh_token !== 'owner-refresh') return send({ error: 'invalid_grant' }, 401);
        accessToken = 'refreshed-owner-session';
        return send(identitySession());
      }
      if (path === '/auth/v1/logout') {
        response.writeHead(204);
        return response.end();
      }
      if (path === '/v1/wallet/me')
        return send({
          wallet: {
            id: 'owner-wallet',
            address: OWNER,
            chain_id: 125,
            kind: 'embedded',
            binding_state: 'bound',
            created_at: '2026-01-01T00:00:00Z',
            last_used_at: null,
          },
          chain: { id: 125, rpc_url: `${apiUrl}/rpc`, explorer_url: apiUrl },
        });
      if (path === `/api/v2/addresses/${AGENT}/token-balances`)
        return send([{ token: { address_hash: TOKEN, type: 'ERC-20' }, value: '300' }]);
      if (path === '/v1/agent/auth/challenge') {
        createdDid = String(body.did);
        return send({
          did: createdDid,
          nonce: 'one-use-nonce',
          expires_in: 60,
          message: `paxeer-agent-auth:${createdDid}:one-use-nonce`,
        });
      }
      if (path === '/v1/agent/auth/verify') {
        publicKey = String(body.public_key);
        const signed = ed25519.verify(
          hexToBytes(String(body.signature)),
          new TextEncoder().encode(`paxeer-agent-auth:${createdDid}:one-use-nonce`),
          hexToBytes(publicKey)
        );
        if (!signed) return send({ error: 'invalid_signature' }, 401);
        return send({ did: createdDid, token: 'agent-session', is_frozen: false });
      }
      if (path === '/v1/agent/provision') {
        if (!request.headers['x-agent-signature'] || request.headers['x-agent-key'] !== createdDid)
          return send({ error: 'invalid_signature' }, 401);
        return send({
          wallet: { id: 'new-wallet', address: AGENT, chain_id: 125 },
          provision: { state: 'active', awaiting: null },
        });
      }
      if (path === '/v1/agent/me')
        return send({
          did: createdDid,
          wallet: { id: 'new-wallet', address: AGENT, chain_id: 125 },
        });
      if (path === '/v1/agents')
        return send({ agents: [{ ...detail, address: AGENT, mode: detail.policy.mode }] });
      if (path.endsWith('/claim')) {
        const did = path.slice('/v1/agents/'.length, -'/claim'.length);
        if (
          publicKey &&
          !ed25519.verify(
            hexToBytes(String(body.signature)),
            agentClaimDigest(did, USER, BigInt(String(body.expires))),
            hexToBytes(publicKey)
          )
        )
          return send({ error: 'bad_claim_signature' }, 401);
        if (Object.keys(body).sort().join(',') !== 'expires,signature')
          return send({ error: 'invalid_body' }, 400);
        return send({ did, owner_user_id: USER });
      }
      if (path === `/v1/agents/${DID}`) {
        if (failDetail) {
          failDetail = false;
          return send({ error: 'temporarily_unavailable' }, 503);
        }
        return send(detail);
      }
      if (path.endsWith('/activity'))
        return send({
          did: DID,
          events: [
            {
              kind: 'transaction',
              to_address: OWNER,
              value_wei: '9007199254740993123',
              tx_hash: HASH,
              created_at: '2026-01-01T00:00:00Z',
            },
          ],
        });
      if (path.endsWith('/freeze')) {
        if (failFreeze) {
          failFreeze = false;
          return send({ error: 'temporarily_unavailable' }, 503);
        }
        detail.is_frozen = true;
        if (invalidateAfter === '/freeze') valid = false;
        return send({ did: DID, is_frozen: true });
      }
      if (path.endsWith('/unfreeze')) {
        detail.is_frozen = false;
        return send({ did: DID, is_frozen: false });
      }
      if (path.endsWith('/policy')) {
        Object.assign(detail.policy, body);
        if (invalidateAfter === '/policy') valid = false;
        return send({ did: DID, policy: detail.policy });
      }
      if (path.endsWith('/rules') && method === 'GET')
        return send({ did: DID, rules: detail.rules });
      if (path.endsWith('/budgets') && method === 'GET')
        return send({ did: DID, budgets: detail.budgets });
      if (path.endsWith('/rules') && method === 'POST') return send({ rule: { ...body, id: '3' } });
      if (path.endsWith('/budgets') && method === 'POST')
        return send({ budget: { ...body, id: '4' } });
      if (method === 'DELETE' && path.includes('/rules/')) {
        detail.rules = [];
        if (invalidateAfter === '/rules/1') valid = false;
        return send({ deleted: true });
      }
      if (method === 'DELETE' && path.includes('/budgets/')) {
        detail.budgets = [];
        return send({ deactivated: true });
      }
      if (path.endsWith('/fund')) {
        if (!body.token) nativeBalance += BigInt(String(body.amount));
        return send({ tx_hash: HASH, from: OWNER, to: AGENT });
      }
      if (path.endsWith('/sweep')) {
        if (rejectSweep) return send({ error: 'invalid_body' }, 400);
        if (failSweep) return send({ error: 'outcome_unknown' }, 503);
        const value = body.token ? 0n : BigInt(String(body.amount));
        const gas = body.token ? TOKEN_GAS : NATIVE_GAS;
        // Model the owner route's padded gas limit and fee cap, then the mined fee.
        const required = value + ((gas * 120n) / 100n) * ((BASE_FEE * 120n) / 100n + TIP);
        if (required > nativeBalance)
          return send(
            { error: 'send_failed', detail: 'Insufficient funds for gas and value' },
            502
          );
        nativeBalance -= value + gas * (BASE_FEE + TIP);
        return send({ tx_hash: HASH, from: AGENT, to: OWNER });
      }
      send({ error: 'not_found' }, 404);
    } catch {
      response.writeHead(500);
      response.end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Server unavailable');
  apiUrl = `http://127.0.0.1:${address.port}`;
  vi.stubEnv('NEXT_PUBLIC_PAXEER_WALLET_API', apiUrl);
  vi.stubEnv('NEXT_PUBLIC_PAXEER_RPC_URL', `${apiUrl}/rpc`);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', apiUrl);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'owner-public-test-key');
  vi.stubEnv('NEXT_PUBLIC_AUTH_REDIRECT_URL', '');
  initBlockscout({ baseUrl: apiUrl });
  const localFetch = globalThis.fetch;
  vi.stubGlobal('fetch', ((input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== apiUrl) throw new Error('Only the local service is available');
    return localFetch(input, init);
  }) as typeof fetch);
  runtime = {
    owner: new OwnerClient({ apiUrl, token: 'owner-session' }),
    agent: new AgentClient({ apiUrl }),
    ownerUserId: USER,
    ownerAddress: OWNER,
    isCurrent: () => valid,
    balances: async () => ({
      native_wei: detail.wallet!.native_wei,
      tokens: [{ token: TOKEN, balance: '300' }],
    }),
  };
});
afterEach(async () => {
  await view?.unmount();
  view = undefined;
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve()))
  );
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  localStorage.clear();
});
async function render(node: React.ReactNode) {
  view = await mount(<LocaleProvider>{node}</LocaleProvider>);
  return view;
}
async function renderDetail() {
  const mounted = await render(<AgentDetail runtime={runtime} did={DID} />);
  await mounted.until(() => !!mounted.query('input[name="amount"]'));
  return mounted;
}
async function click(label: string, root: ParentNode = document) {
  const button = Array.from(root.querySelectorAll('button')).find(
    (item) => item.textContent?.trim() === label || item.getAttribute('aria-label') === label
  );
  if (!button) throw new Error(`Missing button: ${label}`);
  await act(async () => button.click());
}
async function settle(check: () => boolean) {
  await view!.until(check);
}
const writes = (suffix: string) =>
  calls.filter((call) => call.method !== 'GET' && call.path.endsWith(suffix));
async function confirm() {
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog).not.toBeNull();
  await click('Confirm transfer', dialog);
}

async function renderOwnerApp(protectedSession = false) {
  await render(
    <WalletProvider local={protectedSession ? { store: createMemoryStore() } : undefined}>
      <WalletProbe />
      <AgentWalletsWidget />
    </WalletProvider>
  );
  await settle(() => walletContext?.status === 'signed-out');
  expect(calls.filter((call) => call.path.startsWith('/v1/agents'))).toHaveLength(0);
  await act(async () => {
    await walletContext!.sendEmailCode('owner@example.test');
    await walletContext!.verifyEmailCode('owner@example.test', '593827');
  });
  await settle(() => view!.container.textContent!.includes('Trader'));
}

async function openOwnerDetail() {
  await click('Trader');
  await settle(() => !!view!.query('[name="amount"]'));
}

test('default widget authenticates from the wallet session and confirms owner transfers', async () => {
  await renderOwnerApp();
  await openOwnerDetail();
  expect(view!.container.textContent).toContain('9007199254740993123');
  expect(view!.container.textContent).toContain(TOKEN);
  expect(view!.container.textContent).toContain(HASH);
  for (const [label, route] of [
    ['Fund', '/fund'],
    ['Withdraw', '/sweep'],
  ]) {
    await view!.type('[name="amount"]', '9007199254740993123');
    await click(label);
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('9007199254740993123');
    expect(dialog.textContent).toContain(OWNER);
    expect(dialog.textContent).toContain(AGENT);
    expect(writes(route)).toHaveLength(0);
    await confirm();
    await settle(() => writes(route).length === 1);
    await settle(
      () =>
        !view!
          .all<HTMLButtonElement>('button')
          .find((button) => button.textContent === 'Fund')
          ?.matches(':disabled')
    );
  }
  expect(authorizations.every((value) => value === 'Bearer owner-session')).toBe(true);
  expect(calls.some((call) => call.path === '/v1/wallet/send')).toBe(false);
});

test('default widget uses refreshed C5 credentials without replacing its screen', async () => {
  const identities = vi.spyOn(IdentitySession, 'create');
  await renderOwnerApp();
  await openOwnerDetail();
  await act(async () => {
    const result = await identities.mock.results[0].value.client.auth.refreshSession();
    expect(result.error).toBeNull();
  });
  await view!.type('[name="amount"]', '19');
  await click('Fund');
  await confirm();
  await settle(() => writes('/fund').length === 1);
  expect(authorizations.at(-1)).toBe('Bearer refreshed-owner-session');
  expect(view!.query('[name="amount"]')).not.toBeNull();
});

test('default widget discards transfer confirmation when the owner signs out', async () => {
  await renderOwnerApp();
  await openOwnerDetail();
  await view!.type('[name="amount"]', '19');
  await click('Fund');
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  await act(async () => {
    await walletContext!.signOut();
  });
  await settle(() => document.querySelector('[role="dialog"]') === null);
  expect(writes('/fund')).toHaveLength(0);
  expect(view!.container.textContent).toContain('Sign in to your owner account');
  expect(view!.container.textContent).not.toContain('Trader');
});

test('default widget refuses an identity change during transfer confirmation', async () => {
  const identities = vi.spyOn(IdentitySession, 'create');
  await renderOwnerApp();
  await openOwnerDetail();
  await view!.type('[name="amount"]', '19');
  await click('Fund');
  sessionUserId = 'another-owner';
  await act(async () => {
    const result = await identities.mock.results[0].value.client.auth.refreshSession();
    expect(result.error).toBeNull();
  });
  await confirm();
  await settle(() => !!view!.query('[name="ownerEmail"]'));
  expect(writes('/fund')).toHaveLength(0);
});

test('protected owner sign-in stays in memory and wallet lock closes agent management', async () => {
  await renderOwnerApp(true);
  await act(async () => {
    await walletContext!.setEmbeddedLock('593827');
  });
  await settle(() => !!view!.query('[name="ownerEmail"]'));
  expect(localStorage.getItem('sb-127-auth-token')).toBeNull();
  await click('Send code');
  await settle(() => !!view!.query('[name="ownerCode"]'));
  await view!.type('[name="ownerCode"]', '593827');
  await click('Verify code');
  await settle(() => view!.container.textContent!.includes('Trader'));
  expect(localStorage.getItem('sb-127-auth-token')).toBeNull();
  await openOwnerDetail();
  await view!.type('[name="amount"]', '7');
  await click('Withdraw');
  await act(async () => {
    walletContext!.lockEmbedded();
  });
  await settle(() => document.querySelector('[role="dialog"]') === null);
  expect(writes('/sweep')).toHaveLength(0);
  expect(view!.container.textContent).not.toContain('Trader');
});

test('owner sign-in can correct an email and request a new code after rejection', async () => {
  await renderOwnerApp(true);
  await act(async () => {
    await walletContext!.setEmbeddedLock('593827');
  });
  await settle(() => !!view!.query('[name="ownerEmail"]'));
  await view!.type('[name="ownerEmail"]', 'wrong@example.test');
  await click('Send code');
  await settle(() => !!view!.query('[name="ownerCode"]'));
  await view!.type('[name="ownerCode"]', '000000');
  await click('Verify code');
  await settle(() => !!view!.query('[role="alert"]'));
  await click('Back');
  expect(view!.query('[name="ownerCode"]')).toBeNull();
  expect(view!.query<HTMLInputElement>('[name="ownerEmail"]')!.disabled).toBe(false);
  await view!.type('[name="ownerEmail"]', 'owner@example.test');
  await click('Send code');
  await settle(() => !!view!.query('[name="ownerCode"]'));
  await view!.type('[name="ownerCode"]', '593827');
  await click('Verify code');
  await settle(() => view!.container.textContent!.includes('Trader'));
  expect(calls.filter((call) => call.path === '/auth/v1/otp').at(-1)?.body.email).toBe(
    'owner@example.test'
  );
});

test('default widget creates and claims agents through authenticated C14 clients', async () => {
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn(() => 'blob:agent-key'),
  });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  await renderOwnerApp();
  await click('Create agent');
  await view!.type('[name="agentName"]', 'trader');
  await click('Create agent');
  await settle(() => view!.container.textContent!.includes('Agent created.'));
  expect(download).toHaveBeenCalledOnce();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:agent-key');
  expect(writes('/claim')[0].path).toBe(`/v1/agents/${createdDid}/claim`);
  expect(view!.container.textContent).not.toContain('private_key');
  await click('Back');
  await click('Claim agent');
  expect(view!.container.textContent).toContain(USER);
  publicKey = '';
  const claim = buildClaim({ privateKey: new Uint8Array(32).fill(7), did: DID, ownerUserId: USER });
  await view!.type('[name="claimCode"]', JSON.stringify({ did: DID, ...claim }));
  await click('Claim agent');
  await settle(() => view!.container.textContent!.includes('Agent claimed'));
  expect(writes('/claim')[1].body).toEqual(claim);
});

test('default widget edits limits, pauses and resumes with owner credentials', async () => {
  await renderOwnerApp();
  await openOwnerDetail();
  await view!.type('[name="mode"]', 'read_only');
  await view!.type('[name="max_tx_value_wei"]', '0');
  await click('Save policy');
  await settle(() => writes('/policy').length === 1);
  await click('Pause');
  await settle(() => !!view!.all('button').find((button) => button.textContent === 'Resume'));
  await click('Resume');
  await settle(() => writes('/unfreeze').length === 1);
  expect(writes('/policy')[0].body).toMatchObject({ mode: 'read_only', max_tx_value_wei: '0' });
  expect(authorizations.every((value) => value === 'Bearer owner-session')).toBe(true);
});

test('default widget resumes a failed revocation after reopening with the saved owner session', async () => {
  failFreeze = true;
  await renderOwnerApp();
  await openOwnerDetail();
  await click('Review revocation');
  await settle(() => view!.container.textContent!.includes('Start revocation'));
  await click('Start revocation');
  await settle(() => !!document.querySelector('[role="dialog"]'));
  expect(document.querySelector('[role="dialog"]')!.textContent).toContain('300');
  expect(document.querySelector('[role="dialog"]')!.textContent).toContain(TOKEN);
  expect(document.querySelector('[role="dialog"]')!.textContent).toContain(OWNER);
  await confirm();
  await settle(
    () => document.querySelector('[role="dialog"]')?.textContent?.includes(NATIVE_SWEEP) === true
  );
  await confirm();
  await settle(() => view!.container.textContent!.includes('Revocation stopped'));
  await view!.unmount();
  view = undefined;
  await render(
    <WalletProvider>
      <WalletProbe />
      <AgentWalletsWidget />
    </WalletProvider>
  );
  await settle(() => view!.container.textContent!.includes('Trader'));
  await openOwnerDetail();
  await click('Resume revocation');
  await settle(() => writes('/budgets/2').length === 1);
  expect(writes('/sweep')).toHaveLength(2);
  expect(writes('/freeze')).toHaveLength(2);
  expect(writes('/rules/1')).toHaveLength(1);
  expect(writes('/policy')[0].body).toMatchObject({ mode: 'read_only', max_tx_value_wei: '0' });
});

// The screen uses the SDK over a local HTTP owner and agent service.
test('lists agents and opens balances, modes, caps, budgets, rules and activity', async () => {
  await render(<AgentWalletsWidget runtime={runtime} />);
  await settle(() => view!.container.textContent!.includes('Trader'));
  await click('Trader');
  await settle(() => !!view!.query('input[name="amount"]'));
  expect(view!.container.textContent).toContain(AGENT);
  expect(view!.container.textContent).toContain('9007199254740993123');
  expect(view!.container.textContent).toContain(TOKEN);
  expect(view!.container.textContent).toContain('Trading only');
  expect(view!.container.textContent).toContain('Remaining: 90');
  expect(view!.container.textContent).toContain(HASH);
  expect(view!.query<HTMLInputElement>('[name="max_daily_value_wei"]')!.value).toBe('50');
});

test('retries a failed detail read without leaving agent management', async () => {
  failDetail = true;
  await render(<AgentDetail runtime={runtime} did={DID} />);
  await settle(() => !!view!.query('[role="alert"]'));
  expect(view!.container.textContent).toContain('The request could not be completed.');
  expect(view!.query('[name="amount"]')).toBeNull();
  await click('Refresh');
  await settle(() => !!view!.query('[name="amount"]'));
  expect(view!.container.textContent).toContain(AGENT);
  expect(view!.query('[role="alert"]')).toBeNull();
  expect(calls.filter((call) => call.path === `/v1/agents/${DID}`)).toHaveLength(2);
  expect(calls.filter((call) => call.method !== 'GET')).toHaveLength(0);
});

test.each(['fund', 'withdraw'] as const)(
  '%s requires exact amount and full address confirmation before its owner route',
  async (kind) => {
    await renderDetail();
    const exact = '9007199254740993123';
    await view!.type('[name="amount"]', exact);
    await view!.type('[name="token"]', TOKEN);
    await click(kind === 'fund' ? 'Fund' : 'Withdraw');
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain(exact);
    expect(dialog.textContent).toContain(OWNER);
    expect(dialog.textContent).toContain(AGENT);
    expect(dialog.textContent).toContain(TOKEN);
    expect(writes(kind === 'fund' ? '/fund' : '/sweep')).toHaveLength(0);
    await confirm();
    await settle(() => writes(kind === 'fund' ? '/fund' : '/sweep').length === 1);
    expect(writes(kind === 'fund' ? '/fund' : '/sweep')[0].body).toEqual({
      amount: exact,
      token: TOKEN,
      ...(kind === 'withdraw' ? { to: OWNER } : {}),
    });
  }
);

test('cancelled transfer and changed owner session never call the owner route', async () => {
  await renderDetail();
  await view!.type('[name="amount"]', '12');
  await click('Fund');
  await click('Cancel', document.querySelector('[role="dialog"]')!);
  expect(writes('/fund')).toHaveLength(0);
  await click('Fund');
  valid = false;
  await confirm();
  expect(writes('/fund')).toHaveLength(0);
});

test('replacing the owner runtime dismisses a transfer that has not been confirmed', async () => {
  function SessionChange() {
    const [session, setSession] = useState(runtime);
    return (
      <>
        <button onClick={() => setSession({ ...runtime })}>Replace owner session</button>
        <AgentDetail runtime={session} did={DID} />
      </>
    );
  }
  await render(<SessionChange />);
  await settle(() => !!view!.query('[name="amount"]'));
  await view!.type('[name="amount"]', '12');
  await click('Fund');
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  await click('Replace owner session');
  await settle(() => !!view!.query('[name="amount"]'));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(writes('/fund')).toHaveLength(0);
  await view!.type('[name="amount"]', '24');
  await click('Fund');
  expect(document.querySelector('[role="dialog"]')!.textContent).toContain('24');
  await confirm();
  await settle(() => writes('/fund').length === 1);
  expect(writes('/fund')[0].body).toEqual({ amount: '24', token: null });
});

test('refuses invalid amounts and token addresses before confirmation', async () => {
  await renderDetail();
  for (const value of ['0', '-1', '1.2', (1n << 256n).toString()]) {
    await view!.type('[name="amount"]', value);
    await click('Fund');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  }
  await view!.type('[name="amount"]', '2');
  await view!.type('[name="token"]', '0x1234');
  await click('Withdraw');
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(writes('/sweep')).toHaveLength(0);
});

test('pauses and resumes through existing owner routes', async () => {
  await renderDetail();
  await click('Pause');
  await settle(() => !!view!.all('button').find((item) => item.textContent === 'Resume'));
  await click('Resume');
  await settle(() => writes('/unfreeze').length === 1);
  expect(writes('/freeze')).toHaveLength(1);
});

test('edits policy mode and all caps using the core plan', async () => {
  await renderDetail();
  await view!.type('[name="mode"]', 'full');
  await view!.type('[name="max_tx_value_wei"]', '12345678901234567890');
  await view!.type('[name="max_daily_value_wei"]', '222');
  await view!.type('[name="max_approve_wei"]', '333');
  await view!.type('[name="rate"]', '15');
  await view!.type('[name="reset"]', '5');
  await click('Save policy');
  await settle(() => writes('/policy').length === 1);
  expect(writes('/policy')[0].body).toEqual({
    ...detail.policy,
    mode: 'full',
    max_tx_value_wei: '12345678901234567890',
    max_daily_value_wei: '222',
    max_approve_wei: '333',
    rate_limit_per_min: 15,
    daily_reset_utc_hour: 5,
  });
});

test('adds and removes budgets and rules over the SDK', async () => {
  await renderDetail();
  await view!.type('[name="budgetCap"]', '400');
  await view!.type('[name="budgetToken"]', TOKEN);
  await view!.type('[name="budgetTarget"]', AGENT);
  await click('Add budget');
  await settle(() => writes('/budgets').length === 1);
  expect(writes('/budgets')[0].body).toEqual({
    cap_wei: '400',
    expires_in_seconds: 3600,
    token: TOKEN,
    target_contract: AGENT,
  });
  await settle(() => !view!.query('fieldset[disabled]'));
  await view!.type('[name="ruleSubject"]', 'selector');
  await view!.type('[name="ruleValue"]', '0xa9059cbb');
  await view!.type('[name="ruleCap"]', '25');
  await view!.type('[name="ruleNote"]', 'Transfer');
  await click('Add rule');
  await settle(() => writes('/rules').length === 1);
  expect(writes('/rules')[0].body).toEqual({
    effect: 'allow',
    subject: 'selector',
    value: '0xa9059cbb',
    max_value_wei: '25',
    note: 'Transfer',
  });
  await settle(() => !view!.query('fieldset[disabled]'));
  await click('Remove rule 1');
  await settle(() => writes('/rules/1').length === 1);
  await settle(() => !view!.query('fieldset[disabled]'));
  await click('Remove budget 2');
  await settle(() => writes('/budgets/2').length === 1);
});

test('invalid policy edit does not reach the owner', async () => {
  await renderDetail();
  await view!.type('[name="max_tx_value_wei"]', '-3');
  await click('Save policy');
  expect(writes('/policy')).toHaveLength(0);
  expect(view!.container.textContent).toContain('Check the entered values.');
});

test('creates with real signatures and hands the key file over once with erased bytes', async () => {
  let delivered: AgentKeyFile | undefined;
  let count = 0;
  await render(
    <CreateAgent
      runtime={runtime}
      deliverKeyFile={(file) => {
        delivered = file;
        count++;
        const data = JSON.parse(new TextDecoder().decode(file.bytes));
        expect(data.did).toBe(createdDid);
        expect(data.private_key).toMatch(/^[a-f0-9]{64}$/);
      }}
    />
  );
  await view!.type('[name="agentName"]', 'trader');
  await click('Create agent');
  await settle(() => view!.container.textContent!.includes('Agent created.'));
  expect(count).toBe(1);
  expect(delivered!.bytes.every((byte) => byte === 0)).toBe(true);
  expect(view!.container.textContent).not.toContain('private_key');
  await click('Create agent');
  expect(count).toBe(1);
  expect(
    calls.filter((call) => call.path.startsWith('/v1/agent/')).map((call) => call.path)
  ).toEqual([
    '/v1/agent/auth/challenge',
    '/v1/agent/auth/verify',
    '/v1/agent/provision',
    '/v1/agent/me',
  ]);
  expect(writes('/claim')).toHaveLength(1);
});

test('download releases the object URL, element and key bytes', async () => {
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn(() => 'blob:agent-key'),
  });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const file: AgentKeyFile = {
    name: 'agent.json',
    mediaType: 'application/json',
    bytes: new Uint8Array([1, 2, 3]),
  };
  await downloadAgentKey(file);
  expect(clickSpy).toHaveBeenCalledOnce();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:agent-key');
  expect(document.querySelector('a[download]')).toBeNull();
  expect([...file.bytes]).toEqual([0, 0, 0]);
});

test('erases delivered key bytes even when object URL cleanup fails', async () => {
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL() {
        return 'blob:agent-key';
      }
      static revokeObjectURL() {
        throw new Error('Download cleanup failed');
      }
    }
  );
  const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const file: AgentKeyFile = {
    name: 'agent.json',
    mediaType: 'application/json',
    bytes: new Uint8Array([1, 2, 3]),
  };
  await expect(downloadAgentKey(file)).rejects.toThrow('Download cleanup failed');
  expect(clickSpy).toHaveBeenCalledOnce();
  expect(document.querySelector('a[download]')).toBeNull();
  expect([...file.bytes]).toEqual([0, 0, 0]);
});

test('claims a pasted code without sending extra claim fields', async () => {
  await render(<ClaimAgent runtime={runtime} />);
  const claim = buildClaim({ privateKey: new Uint8Array(32).fill(7), did: DID, ownerUserId: USER });
  await view!.type('[name="claimCode"]', JSON.stringify({ did: DID, ...claim }));
  await click('Claim agent');
  await settle(() => view!.container.textContent!.includes('Agent claimed'));
  expect(writes('/claim')[0].body).toEqual(claim);
  expect(view!.container.textContent).toContain(USER);
});

test('scans a claim code and stops the camera before claiming', async () => {
  await render(<ClaimAgent runtime={runtime} />);
  await click('Scan code');
  await settle(() => camera.read !== null);
  const claim = buildClaim({ privateKey: new Uint8Array(32).fill(8), did: DID, ownerUserId: USER });
  await act(async () => camera.read!(JSON.stringify({ did: DID, ...claim })));
  expect(camera.stops).toBeGreaterThan(0);
  expect(writes('/claim')).toHaveLength(0);
  await click('Claim agent');
  await settle(() => writes('/claim').length === 1);
});

test('rejects expired, malformed and extra-field claim codes', () => {
  const base = { did: DID, expires: '160', signature: 'a'.repeat(128) };
  expect(parseAgentClaim(JSON.stringify(base), 100).did).toBe(DID);
  for (const value of [
    { ...base, expires: '99' },
    { ...base, expires: '500' },
    { ...base, did: 'invalid' },
    { ...base, signature: 'abc' },
    { ...base, private_key: 'secret' },
  ])
    expect(() => parseAgentClaim(JSON.stringify(value), 100)).toThrow();
});

test('revokes with individual exact sweep confirmations and resumes a failed freeze after reopening', async () => {
  failFreeze = true;
  await renderDetail();
  await click('Review revocation');
  await settle(() => view!.container.textContent!.includes('Start revocation'));
  expect(writes('/sweep')).toHaveLength(0);
  await click('Start revocation');
  await settle(() => !!document.querySelector('[role="dialog"]'));
  expect(document.querySelector('[role="dialog"]')!.textContent).toContain('300');
  expect(document.querySelector('[role="dialog"]')!.textContent).toContain(TOKEN);
  await confirm();
  await settle(
    () => document.querySelector('[role="dialog"]')?.textContent?.includes(NATIVE_SWEEP) === true
  );
  expect(writes('/sweep')).toHaveLength(1);
  await confirm();
  await settle(() => view!.container.textContent!.includes('Revocation stopped'));
  expect(writes('/sweep').map((call) => call.body)).toEqual([
    { token: TOKEN, amount: '300', to: OWNER },
    { token: null, amount: NATIVE_SWEEP, to: OWNER },
  ]);
  expect(nativeBalance).toBe(NATIVE_RESERVE - NATIVE_GAS * (BASE_FEE + TIP));
  expect(view!.query('[name="amount"]')!.matches(':disabled')).toBe(true);
  await view!.unmount();
  view = undefined;
  await renderDetail();
  await click('Resume revocation');
  await settle(() => writes('/budgets/2').length === 1);
  expect(writes('/sweep')).toHaveLength(2);
  expect(writes('/freeze')).toHaveLength(2);
  expect(writes('/policy')[0].body).toMatchObject({
    mode: 'read_only',
    max_tx_value_wei: '0',
    max_daily_value_wei: '0',
    max_approve_wei: '0',
  });
  expect(writes('/rules/1')).toHaveLength(1);
});

test('cancelled revoke sweep remains resumable without issuing a transfer', async () => {
  await renderDetail();
  await click('Review revocation');
  await settle(() => view!.container.textContent!.includes('Start revocation'));
  await click('Start revocation');
  await settle(() => !!document.querySelector('[role="dialog"]'));
  await click('Cancel', document.querySelector('[role="dialog"]')!);
  await settle(() => !view!.query('[aria-busy="true"]'));
  expect(writes('/sweep')).toHaveLength(0);
  expect(view!.container.textContent).not.toContain('may have been submitted');
  await click('Start revocation');
  await settle(() => !!document.querySelector('[role="dialog"]'));
  expect(document.querySelector('[role="dialog"]')!.textContent).toContain('300');
});

const savedRevoke = () =>
  JSON.parse(localStorage.getItem(`paxport:v1:agent-revocations:${OWNER}`)!).value[
    `${USER}:${DID}`
  ];

test('quotes token gas using the exact ERC-20 transfer call', async () => {
  expect(
    await quoteAgentRevokeSweep(
      {
        from: AGENT,
        to: OWNER,
        token: TOKEN,
        amount: '300',
        previousTxHashes: [],
      },
      runtime.isCurrent
    )
  ).toEqual({
    amount: '300',
    feeWei: (((TOKEN_GAS * 120n) / 100n) * (2n * BASE_FEE + TIP)).toString(),
  });
  const estimate = calls.find(
    (call) => call.path === '/rpc' && call.body.method === 'eth_estimateGas'
  );
  expect(estimate?.body.params).toEqual([
    {
      from: AGENT,
      to: TOKEN,
      value: '0x0',
      data: `0xa9059cbb${OWNER.slice(2).padStart(64, '0')}${300n.toString(16).padStart(64, '0')}`,
    },
  ]);
});

async function startRevoke() {
  await renderDetail();
  await click('Review revocation');
  await settle(() => view!.container.textContent!.includes('Start revocation'));
  await click('Start revocation');
}

test('a fee read failure remains resumable after reopening without a transaction hash', async () => {
  failQuote = true;
  await startRevoke();
  await settle(() => view!.container.textContent!.includes('Revocation stopped'));
  expect(writes('/sweep')).toHaveLength(0);
  expect(savedRevoke()).toMatchObject({ next: 0, sweepPending: false });
  expect(view!.container.textContent).not.toContain('may have been submitted');
  await view!.unmount();
  view = undefined;
  failQuote = false;
  await renderDetail();
  await click('Start revocation');
  await settle(() => !!document.querySelector('[role="dialog"]'));
  await confirm();
  await settle(
    () => document.querySelector('[role="dialog"]')?.textContent?.includes(NATIVE_SWEEP) === true
  );
  await confirm();
  await settle(() => writes('/budgets/2').length === 1);
  expect(writes('/sweep')).toHaveLength(2);
});

test('revokes a native-only wallet without funding its gas separately', async () => {
  nativeBalance = 1000000000000000000n;
  detail.wallet!.native_wei = nativeBalance.toString();
  runtime.balances = async () => ({ native_wei: detail.wallet!.native_wei, tokens: [] });
  const expected = (nativeBalance - NATIVE_RESERVE).toString();
  await startRevoke();
  await settle(() => !!document.querySelector('[role="dialog"]'));
  expect(document.querySelector('[role="dialog"]')!.textContent).toContain(expected);
  expect(document.querySelector('[role="dialog"]')!.textContent).toContain(OWNER);
  expect(writes('/sweep')).toHaveLength(0);
  await confirm();
  await settle(() => writes('/budgets/2').length === 1);
  expect(writes('/fund')).toHaveLength(0);
  expect(writes('/sweep').map((call) => call.body)).toEqual([
    { token: null, amount: expected, to: OWNER },
  ]);
  expect(detail.is_frozen).toBe(true);
  expect(detail.policy.mode).toBe('read_only');
  expect(savedRevoke().sweepPending).toBe(false);
});

test('missing RPC configuration refuses revocation before confirmation or submission', async () => {
  vi.stubEnv('NEXT_PUBLIC_PAXEER_RPC_URL', '');
  await startRevoke();
  await settle(() => view!.container.textContent!.includes('Revocation stopped'));
  expect(writes('/sweep')).toHaveLength(0);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(savedRevoke().sweepPending).toBe(false);
  expect(calls.filter((call) => call.path === '/rpc')).toHaveLength(0);
});

test('closing during a native sweep review preserves its exact amount without submission intent', async () => {
  await startRevoke();
  await settle(() => !!document.querySelector('[role="dialog"]'));
  expect(savedRevoke().sweepPending).toBe(false);
  await confirm();
  await settle(
    () => document.querySelector('[role="dialog"]')?.textContent?.includes(NATIVE_SWEEP) === true
  );
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain(NATIVE_RESERVE.toString());
  expect(dialog.textContent).toContain(AGENT);
  expect(dialog.textContent).toContain(OWNER);
  expect(savedRevoke()).toMatchObject({ next: 1, sweepPending: false });
  expect(savedRevoke().steps[1].amount).toBe(NATIVE_SWEEP);
  await view!.unmount();
  view = undefined;
  await renderDetail();
  await click('Resume revocation');
  await settle(
    () => document.querySelector('[role="dialog"]')?.textContent?.includes(NATIVE_SWEEP) === true
  );
  expect(writes('/sweep')).toHaveLength(1);
  await confirm();
  await settle(() => writes('/budgets/2').length === 1);
  expect(writes('/sweep')[1].body.amount).toBe(NATIVE_SWEEP);
});

test('a native balance change during review requires a new exact confirmation', async () => {
  await startRevoke();
  await settle(() => !!document.querySelector('[role="dialog"]'));
  await confirm();
  await settle(
    () => document.querySelector('[role="dialog"]')?.textContent?.includes(NATIVE_SWEEP) === true
  );
  nativeBalance -= 1000n;
  await confirm();
  await settle(() => view!.container.textContent!.includes('Revocation stopped'));
  expect(writes('/sweep')).toHaveLength(1);
  expect(savedRevoke()).toMatchObject({ next: 1, sweepPending: false });
  await click('Resume revocation');
  const updated = (BigInt(NATIVE_SWEEP) - 1000n).toString();
  await settle(
    () => document.querySelector('[role="dialog"]')?.textContent?.includes(updated) === true
  );
  await confirm();
  await settle(() => writes('/budgets/2').length === 1);
  expect(writes('/sweep')[1].body.amount).toBe(updated);
});

test('native quoting waits for the token withdrawal to settle and resumes without replaying it', async () => {
  receiptPending = true;
  await startRevoke();
  await settle(() => !!document.querySelector('[role="dialog"]'));
  await confirm();
  await settle(() => view!.container.textContent!.includes('Revocation stopped'));
  expect(writes('/sweep')).toHaveLength(1);
  expect(savedRevoke()).toMatchObject({ next: 1, sweepPending: false });
  receiptPending = false;
  await click('Resume revocation');
  await settle(
    () => document.querySelector('[role="dialog"]')?.textContent?.includes(NATIVE_SWEEP) === true
  );
  await confirm();
  await settle(() => writes('/budgets/2').length === 1);
  expect(writes('/sweep')).toHaveLength(2);
});

test('a definitive owner refusal permits a confirmed retry after reopening', async () => {
  rejectSweep = true;
  await startRevoke();
  await settle(() => !!document.querySelector('[role="dialog"]'));
  await confirm();
  await settle(() => view!.container.textContent!.includes('Revocation stopped'));
  expect(savedRevoke()).toMatchObject({ next: 0, sweepPending: false });
  expect(writes('/sweep')).toHaveLength(1);
  await view!.unmount();
  view = undefined;
  rejectSweep = false;
  await renderDetail();
  await click('Start revocation');
  await settle(() => !!document.querySelector('[role="dialog"]'));
  expect(writes('/sweep')).toHaveLength(1);
  await confirm();
  await settle(
    () => document.querySelector('[role="dialog"]')?.textContent?.includes(NATIVE_SWEEP) === true
  );
  await confirm();
  await settle(() => writes('/budgets/2').length === 1);
  expect(writes('/sweep')).toHaveLength(3);
});

test('an uncertain native sweep persists the reviewed fee-adjusted amount for reconciliation', async () => {
  await startRevoke();
  await settle(() => !!document.querySelector('[role="dialog"]'));
  await confirm();
  await settle(
    () => document.querySelector('[role="dialog"]')?.textContent?.includes(NATIVE_SWEEP) === true
  );
  failSweep = true;
  await confirm();
  await settle(() => view!.container.textContent!.includes('may have been submitted'));
  expect(savedRevoke()).toMatchObject({ next: 1, sweepPending: true });
  expect(savedRevoke().steps[1].amount).toBe(NATIVE_SWEEP);
  expect(writes('/sweep')).toHaveLength(2);
  await view!.unmount();
  view = undefined;
  runtime.verifyWithdrawal = vi.fn(async () => true);
  await renderDetail();
  await view!.type('[name="reconcileHash"]', HASH);
  await click('Verify withdrawal');
  await settle(() => view!.container.textContent!.includes('Resume revocation'));
  expect(runtime.verifyWithdrawal).toHaveBeenCalledWith({
    from: AGENT,
    to: OWNER,
    token: null,
    amount: NATIVE_SWEEP,
    txHash: HASH,
  });
  await click('Resume revocation');
  await settle(() => writes('/budgets/2').length === 1);
  expect(writes('/sweep')).toHaveLength(2);
});

test.each([0n, 1n])(
  'a %s wei fee balance stops before submission and permits confirmed funding to resume',
  async (initialBalance) => {
    nativeBalance = initialBalance;
    detail.wallet!.native_wei = initialBalance.toString();
    await startRevoke();
    await settle(() => view!.container.textContent!.includes('Revocation stopped'));
    expect(writes('/sweep')).toHaveLength(0);
    expect(savedRevoke().sweepPending).toBe(false);
    await view!.type('[name="amount"]', NATIVE_BALANCE.toString());
    await view!.type('[name="token"]', TOKEN);
    await click('Fund');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(writes('/fund')).toHaveLength(0);
    await view!.type('[name="token"]', '');
    await click('Fund');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain(AGENT);
    expect(writes('/fund')).toHaveLength(0);
    await confirm();
    await settle(() => writes('/fund').length === 1 && !view!.query('[aria-busy="true"]'));
    expect(
      savedRevoke().steps.filter(
        (step: { kind: string; token?: string | null }) =>
          step.kind === 'sweep' && step.token === null
      )
    ).toHaveLength(1);
    await click('Start revocation');
    await settle(() => !!document.querySelector('[role="dialog"]'));
    await confirm();
    const updated = (BigInt(NATIVE_SWEEP) + initialBalance).toString();
    await settle(
      () => document.querySelector('[role="dialog"]')?.textContent?.includes(updated) === true
    );
    await confirm();
    await settle(() => writes('/budgets/2').length === 1);
    expect(writes('/sweep')).toHaveLength(2);
  }
);

test('refuses a saved revocation belonging to a different agent', async () => {
  await renderDetail();
  await click('Review revocation');
  await settle(() => view!.container.textContent!.includes('Start revocation'));
  await view!.unmount();
  view = undefined;
  const storageKey = `paxport:v1:agent-revocations:${OWNER}`;
  const saved = JSON.parse(localStorage.getItem(storageKey)!);
  saved.value[`${USER}:${DID}`].did = 'did:matrix:other:0123456789abcdef';
  localStorage.setItem(storageKey, JSON.stringify(saved));

  await render(<AgentDetail runtime={runtime} did={DID} />);
  await settle(() => !!view!.query('[role="alert"]'));
  expect(view!.container.textContent).not.toContain('Start revocation');
  expect(view!.query('[name="amount"]')).toBeNull();
  await click('Refresh');
  await settle(() => !!view!.query('[role="alert"]'));
  expect(calls.filter((call) => call.method !== 'GET')).toHaveLength(0);
  expect(JSON.parse(localStorage.getItem(storageKey)!).value).toEqual(saved.value);
});

test.each([
  ['/freeze', '/policy'],
  ['/policy', '/rules/1'],
  ['/rules/1', '/budgets/2'],
])(
  'stops revocation after %s when the owner session changes and resumes at %s',
  async (after, next) => {
    invalidateAfter = after;
    await renderDetail();
    await click('Review revocation');
    await settle(() => view!.container.textContent!.includes('Start revocation'));
    await click('Start revocation');
    await settle(() => !!document.querySelector('[role="dialog"]'));
    await confirm();
    await settle(
      () => document.querySelector('[role="dialog"]')?.textContent?.includes(NATIVE_SWEEP) === true
    );
    await confirm();
    await settle(() => writes(after).length === 1 && !view!.query('[aria-busy="true"]'));
    expect(writes(next)).toHaveLength(0);
    expect(writes('/sweep')).toHaveLength(2);

    invalidateAfter = null;
    valid = true;
    await view!.unmount();
    view = undefined;
    await renderDetail();
    await click('Resume revocation');
    await settle(() => writes('/budgets/2').length === 1 && !view!.query('[aria-busy="true"]'));
    expect(writes('/sweep')).toHaveLength(2);
    for (const suffix of ['/freeze', '/policy', '/rules/1', '/budgets/2']) {
      expect(writes(suffix)).toHaveLength(1);
    }
  }
);

test('an uncertain sweep blocks replay until a verified matching transaction resolves it', async () => {
  failSweep = true;
  runtime.verifyWithdrawal = vi.fn(async () => true);
  await renderDetail();
  await click('Review revocation');
  await settle(() => view!.container.textContent!.includes('Start revocation'));
  await click('Start revocation');
  await settle(() => !!document.querySelector('[role="dialog"]'));
  await confirm();
  await settle(() => view!.container.textContent!.includes('may have been submitted'));
  expect(writes('/sweep')).toHaveLength(1);
  await view!.type('[name="reconcileHash"]', HASH);
  await click('Verify withdrawal');
  await settle(() => view!.container.textContent!.includes('Resume revocation'));
  expect(runtime.verifyWithdrawal).toHaveBeenCalledWith({
    from: AGENT,
    to: OWNER,
    token: TOKEN,
    amount: '300',
    txHash: HASH,
  });
  expect(writes('/sweep')).toHaveLength(1);
});

test('all ten catalogues contain every nonempty screen message', () => {
  const keys = Object.keys(AGENT_WALLETS_MESSAGES.en).sort();
  for (const locale of SUPPORTED_LOCALES) {
    expect(Object.keys(AGENT_WALLETS_MESSAGES[locale]).sort()).toEqual(keys);
    expect(Object.values(AGENT_WALLETS_MESSAGES[locale]).every((text) => text.trim())).toBe(true);
    if (locale !== 'en')
      expect(AGENT_WALLETS_MESSAGES[locale].title).not.toBe(AGENT_WALLETS_MESSAGES.en.title);
  }
});
