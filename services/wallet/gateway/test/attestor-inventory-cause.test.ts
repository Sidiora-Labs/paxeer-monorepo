import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

let client: typeof import('../src/attestor/client.js');
const savedEnv = new Map<string, string | undefined>();

beforeAll(async () => {
  for (const [name, value] of Object.entries({
    NODE_ENV: 'test',
    SUPABASE_URL: process.env.SUPABASE_URL!,
    DATABASE_URL: process.env.DATABASE_URL!,
    WALLET_MASTER_KEY: randomBytes(32).toString('base64'),
    CORS_ORIGINS: process.env.CORS_ORIGINS!,
    HYPERPAXEER_RPC_URL: process.env.HYPERPAXEER_RPC_URL!,
    ATTESTOR_ENDPOINTS: '',
  })) {
    savedEnv.set(name, process.env[name]);
    process.env[name] = value;
  }
  client = await import('../src/attestor/client.js');
});

afterAll(() => {
  for (const [name, value] of savedEnv) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

function inventoryCauseNamesCategoryCodeAndUpstreamStatus(): void {
  const refusal = client.refusalFromWire(
    {
      error: { category: 'token', code: 'agent_invalid', message: 'inventory was refused' },
    },
    'member',
  );
  const fields = Object.keys(refusal);
  expect(client.noteInventoryCause(refusal, 401)).toBe(refusal);
  expect(Object.keys(refusal)).toEqual(fields);
  expect(client.inventoryCauseOf(refusal)).toEqual({
    category: 'token',
    code: 'agent_invalid',
    status: 401,
  });
  const mismatch = new client.AttestorSessionError(
    'inventory_ack_mismatch',
    'participant acknowledged another inventory',
  );
  expect(client.noteInventoryCause(mismatch, 200)).toBe(mismatch);
  expect(client.inventoryCauseOf(mismatch)).toEqual({
    category: 'session',
    code: 'inventory_ack_mismatch',
    status: 200,
  });
  const nonJson = new Error('attestor answered non-JSON with status 502');
  expect(client.noteInventoryCause(nonJson, 502, 'non_json_answer')).toBe(nonJson);
  expect(client.inventoryCauseOf(nonJson)).toEqual({
    category: null,
    code: 'non_json_answer',
    status: 502,
  });

  const available = {
    nodeId: 'member',
    members: [{ id: 'member', spki_sha256: 'approved-pin' }],
    peerPin: 'approved-pin',
    latencyMs: 1,
    identities: ['member'],
  };
  expect(client.inventoryUnavailableCode(available)).toBeNull();
  expect(client.inventoryUnavailableCode({ ...available, nodeId: 'other' })).toBe(
    'member_not_in_document',
  );
  expect(client.inventoryUnavailableCode({ ...available, peerPin: 'different-pin' })).toBe(
    'member_pin_differs',
  );
  expect(client.inventoryUnavailableCode({ ...available, peerPin: undefined })).toBe(
    'member_pin_differs',
  );
  expect(client.inventoryUnavailableCode({ ...available, latencyMs: null })).toBe(
    'member_unreachable',
  );
  expect(client.inventoryUnavailableCode({ ...available, identities: ['member', 'member'] })).toBe(
    'member_identity_repeated',
  );
  expect(client.inventoryUnavailableCode({ ...available, nodeId: null, latencyMs: null })).toBe(
    'member_not_in_document',
  );
  expect(
    client.inventoryUnavailableCode({
      ...available,
      members: [],
      peerPin: undefined,
      latencyMs: null,
    }),
  ).toBe('member_not_in_document');
  expect(
    client.inventoryUnavailableCode({
      ...available,
      peerPin: undefined,
      latencyMs: null,
      identities: ['member', 'member'],
    }),
  ).toBe('member_pin_differs');
  expect(
    client.inventoryUnavailableCode({
      ...available,
      latencyMs: null,
      identities: ['member', 'member'],
    }),
  ).toBe('member_unreachable');
  expect(
    client.inventoryMemberCause({ node_id: 'member', sequence: null, error: 'inventory_refused' }),
  ).toBeNull();
  expect(client.inventoryMemberCause({ node_id: 'member', sequence: '1' })).toBeNull();
}

function inventoryCauseOfAFailedConnectionCarriesNoMessageText(): void {
  const address = new URL(process.env.HYPERPAXEER_RPC_URL!).hostname;
  const port = 10_000 + (randomBytes(2).readUInt16BE() % 50_000);
  const refused = Object.assign(new Error(`connection to ${address}:${port} failed`), {
    code: 'ECONNREFUSED',
  });
  const plain = new Error('private transport detail');
  const timeout = client.noteInventoryCause(
    new Error('attestor request timed out after 10000 ms'),
    null,
    'request_timed_out',
  );
  const cases = [
    { error: refused, code: 'ECONNREFUSED' },
    { error: plain, code: 'transport_error' },
    { error: timeout, code: 'request_timed_out' },
    ...['eCONNREFUSED', 'ECONN REFUSED', '', 'E'.repeat(41), 'ECONNREFUSED\n'].map((code) => ({
      error: Object.assign(new Error('private runtime detail'), { code }),
      code: 'transport_error',
    })),
    {
      error: Object.assign(new Error('private runtime detail'), { code: 'E'.repeat(40) }),
      code: 'E'.repeat(40),
    },
    {
      error: Object.assign(new Error('private timeout detail'), { code: 'ETIMEDOUT' }),
      code: 'ETIMEDOUT',
    },
    ...(
      [
        ['peer_certificate_unavailable', 'participant certificate unavailable'],
        ['peer_outside_inventory', 'participant TLS authority is outside approved inventory'],
      ] as const
    ).map(([code, message]) => ({
      error: client.noteInventoryCause(new Error(message), null, code),
      code,
    })),
  ];
  for (const { error, code } of cases) {
    const cause = client.inventoryCauseOf(error);
    expect(cause).toEqual({ category: null, code, status: null });
    expect(JSON.stringify(cause)).not.toContain(error.message);
    expect(JSON.stringify(cause)).not.toContain(address);
    expect(JSON.stringify(cause)).not.toContain(String(port));
  }
  expect(client.inventoryCauseOf(null)).toEqual({
    category: null,
    code: 'transport_error',
    status: null,
  });
  expect(client.inventoryCauseOf('private thrown text')).toEqual({
    category: null,
    code: 'transport_error',
    status: null,
  });
}

test(
  inventoryCauseNamesCategoryCodeAndUpstreamStatus.name,
  inventoryCauseNamesCategoryCodeAndUpstreamStatus,
);
test(
  inventoryCauseOfAFailedConnectionCarriesNoMessageText.name,
  inventoryCauseOfAFailedConnectionCarriesNoMessageText,
);
