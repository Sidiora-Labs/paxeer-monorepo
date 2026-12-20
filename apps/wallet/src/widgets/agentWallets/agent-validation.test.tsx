// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { AgentClient, OwnerClient, buildClaim } from '@sidioralabs/paxeer-wallet';
import { mount, type Mounted } from '@/account/test/render';
import { SUPPORTED_LOCALES } from '@/lib/locale';
import { AGENT_VALIDATION_MESSAGES } from '@/lib/locale/agent-validation-messages';
import { LocaleProvider } from '@/providers/LocaleProvider';
import type { AgentWalletRuntime } from './AgentWalletsWidget';
import { CreateAgent } from './CreateAgent';
import { ClaimAgent } from './ClaimAgent';

const camera = vi.hoisted(() => ({ read: null as null | ((text: string) => void) }));
vi.mock('html5-qrcode', () => ({
  Html5Qrcode: class {
    isScanning = false;
    async start(_camera: unknown, _options: unknown, read: (text: string) => void) {
      this.isScanning = true;
      camera.read = read;
    }
    async stop() {
      this.isScanning = false;
    }
    clear() {}
  },
}));

const NOW = 1_800_000_000;
const DID = 'did:matrix:trader:0123456789abcdef';
const USER = 'owner-user';
const words = AGENT_VALIDATION_MESSAGES.en;
let view: Mounted | undefined;
let runtime: AgentWalletRuntime;
let now: number;
let fetchClaim: ReturnType<typeof vi.fn<typeof fetch>>;

function signedClaim(expires = NOW + 60) {
  return {
    did: DID,
    ...buildClaim({
      privateKey: new Uint8Array(32).fill(7),
      did: DID,
      ownerUserId: USER,
      expiresAt: expires,
    }),
  };
}

beforeEach(() => {
  localStorage.clear();
  camera.read = null;
  now = NOW * 1000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  vi.stubGlobal('Uint8Array', structuredClone(new Uint8Array()).constructor);
  fetchClaim = vi.fn<typeof fetch>(async () => Response.json({ did: DID, owner_user_id: USER }));
  runtime = {
    owner: new OwnerClient({
      apiUrl: 'http://127.0.0.1',
      token: 'owner-session',
      fetch: fetchClaim,
    }),
    agent: new AgentClient({ apiUrl: 'http://127.0.0.1', fetch: fetchClaim }),
    ownerUserId: USER,
    ownerAddress: '0x1111111111111111111111111111111111111111',
    isCurrent: () => true,
    balances: async () => ({ native_wei: '0', tokens: [] }),
  };
});

afterEach(async () => {
  await view?.unmount();
  view = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function renderForm(kind: 'create' | 'claim') {
  view = await mount(
    <LocaleProvider>
      {kind === 'create' ? <CreateAgent runtime={runtime} /> : <ClaimAgent runtime={runtime} />}
    </LocaleProvider>
  );
}

function expectField(name: string, enabled: boolean, message?: string) {
  const field = view!.query<HTMLInputElement>(`[name="${name}"]`)!;
  expect(view!.query<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(!enabled);
  expect(field.getAttribute('aria-invalid')).toBe(message ? 'true' : null);
  const alerts = view!.all('[role="alert"]');
  expect(alerts).toHaveLength(message ? 1 : 0);
  if (message) {
    expect(alerts[0].textContent).toBe(message);
    expect(alerts[0].id).not.toBe('');
    expect(field.getAttribute('aria-describedby')).toBe(alerts[0].id);
  } else {
    expect(field.hasAttribute('aria-describedby')).toBe(false);
  }
}

test.each([
  ['blank', '', false, undefined],
  ['whitespace', '   ', false, words.nameRule],
  ['129 characters', 'a'.repeat(129), false, words.nameRule],
  ['punctuation', 'agent.name', false, words.nameRule],
  ['valid name', 'agent_1', true, undefined],
  ['128 characters', 'a'.repeat(128), true, undefined],
  ['hyphen and digits', 'Agent-123', true, undefined],
] as const)('Create validates %s inline', async (_title, name, enabled, message) => {
  await renderForm('create');
  await view!.type('[name="agentName"]', name);
  expectField('agentName', enabled, message);
  if (!enabled) {
    await act(async () => {
      view!.query('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(fetchClaim).not.toHaveBeenCalled();
  }
});

test('Create clears the inline error when corrected or emptied', async () => {
  await renderForm('create');
  await view!.type('[name="agentName"]', '   ');
  expectField('agentName', false, words.nameRule);
  await view!.type('[name="agentName"]', 'agent_1');
  expectField('agentName', true);
  await view!.type('[name="agentName"]', '');
  expectField('agentName', false);
});

test.each([
  ['empty', (): string => '', undefined],
  ['malformed JSON', (): string => 'not-a-code', words.claimInvalid],
  ['wrong keys', () => JSON.stringify({ ...signedClaim(), extra: true }), words.claimInvalid],
  [
    'missing signature',
    () => JSON.stringify({ did: DID, expires: String(NOW + 60) }),
    words.claimInvalid,
  ],
  [
    'bad signature',
    () => JSON.stringify({ ...signedClaim(), signature: 'not-a-signature' }),
    words.claimInvalid,
  ],
  ['invalid DID', () => JSON.stringify({ ...signedClaim(), did: 'invalid' }), words.claimInvalid],
  ['expired code', () => JSON.stringify(signedClaim(NOW - 1)), words.claimExpired],
  ['expiry boundary', () => JSON.stringify(signedClaim(NOW)), words.claimExpired],
  ['expiry too far away', () => JSON.stringify(signedClaim(NOW + 301)), words.claimInvalid],
] as const)('Claim validates %s inline and guards submission', async (_title, code, message) => {
  await renderForm('claim');
  await view!.type('[name="claimCode"]', code());
  expectField('claimCode', false, message);
  await act(async () => {
    view!.query('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  expect(fetchClaim).not.toHaveBeenCalled();
  expectField('claimCode', false, message);
});

test('Claim enables a valid signed code at a fixed time and sends only the claim fields', async () => {
  await renderForm('claim');
  const code = signedClaim();
  await view!.type('[name="claimCode"]', JSON.stringify(code));
  expectField('claimCode', true);
  await view!.click('button[type="submit"]');
  expect(fetchClaim).toHaveBeenCalledOnce();
  const [url, options] = fetchClaim.mock.calls[0];
  expect(String(url)).toContain(`/v1/agents/${encodeURIComponent(DID)}/claim`);
  expect(JSON.parse(String(options?.body))).toEqual({
    expires: code.expires,
    signature: code.signature,
  });
  expectField('claimCode', false);
  expect(view!.text('[role="status"]')).toBe('Agent claimed');
});

test('Claim clears the inline message on correction and on empty input', async () => {
  await renderForm('claim');
  await view!.type('[name="claimCode"]', 'not-a-code');
  expectField('claimCode', false, words.claimInvalid);
  await view!.type('[name="claimCode"]', JSON.stringify(signedClaim()));
  expectField('claimCode', true);
  await view!.type('[name="claimCode"]', '');
  expectField('claimCode', false);
});

test('Claim disables a code when it expires while the form is open', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await renderForm('claim');
  await view!.type('[name="claimCode"]', JSON.stringify(signedClaim(NOW + 1)));
  expectField('claimCode', true);
  now += 1000;
  await act(async () => {
    vi.advanceTimersByTime(1000);
  });
  expectField('claimCode', false, words.claimExpired);
});

test('Claim rechecks expiry on submit before its expiry timer runs', async () => {
  await renderForm('claim');
  await view!.type('[name="claimCode"]', JSON.stringify(signedClaim()));
  expectField('claimCode', true);
  now += 60_000;
  await view!.click('button[type="submit"]');
  expect(fetchClaim).not.toHaveBeenCalled();
  expectField('claimCode', false, words.claimExpired);
});

test.each(['invalid', 'expired', 'valid'] as const)(
  'Claim validates a scanned %s code inline',
  async (kind) => {
    await renderForm('claim');
    await view!.click('button[type="button"]');
    await view!.until(() => camera.read !== null);
    const code =
      kind === 'invalid'
        ? 'not-a-code'
        : JSON.stringify(signedClaim(kind === 'expired' ? NOW - 1 : NOW + 60));
    await act(async () => {
      camera.read!(code);
    });
    expect(view!.query<HTMLInputElement>('[name="claimCode"]')!.value).toBe(code);
    expectField(
      'claimCode',
      kind === 'valid',
      kind === 'invalid' ? words.claimInvalid : kind === 'expired' ? words.claimExpired : undefined
    );
    expect(fetchClaim).not.toHaveBeenCalled();
  }
);

test('all ten locales provide the three validation messages', () => {
  expect(Object.keys(AGENT_VALIDATION_MESSAGES).sort()).toEqual([...SUPPORTED_LOCALES].sort());
  for (const locale of SUPPORTED_LOCALES) {
    const messages = AGENT_VALIDATION_MESSAGES[locale];
    expect(Object.keys(messages).sort()).toEqual(['claimExpired', 'claimInvalid', 'nameRule']);
    for (const message of Object.values(messages)) expect(message.trim().length).toBeGreaterThan(0);
    if (locale !== 'en') {
      for (const key of Object.keys(words) as (keyof typeof words)[])
        expect(messages[key]).not.toBe(words[key]);
    }
  }
});
