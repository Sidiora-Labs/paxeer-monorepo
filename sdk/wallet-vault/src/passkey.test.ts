import { hkdfSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import {
  enrolPasskey,
  devicePasskeySupport,
  isPasskeySupported,
  unlockPasskey,
  type PasskeyBrowser,
  type PasskeyErrorCode,
  type PasskeyResult,
  type PasskeySlot,
} from './passkey.js';

interface PrfAnswer {
  enabled?: boolean;
  results?: { first: ArrayBuffer; second?: ArrayBuffer };
}

type Answer = () => Promise<Credential | null>;

class CredentialsDouble implements Pick<CredentialsContainer, 'create' | 'get'> {
  readonly createCalls: CredentialCreationOptions[] = [];
  readonly getCalls: CredentialRequestOptions[] = [];

  constructor(
    private readonly createAnswer: Answer = async () => null,
    private readonly getAnswer: Answer = async () => null
  ) {}

  async create(options: CredentialCreationOptions = {}): Promise<Credential | null> {
    this.createCalls.push(options);
    return this.createAnswer();
  }

  async get(options: CredentialRequestOptions = {}): Promise<Credential | null> {
    this.getCalls.push(options);
    return this.getAnswer();
  }
}

const enrollmentOptions = {
  rpName: 'Paxeer Wallet',
  hostname: 'wallet.example',
  displayLabel: 'Device wallet',
};

function slot(): PasskeySlot {
  return {
    credentialId: new Uint8Array([3, 17, 29, 41]),
    salt: new Uint8Array(32).fill(7),
    rpId: enrollmentOptions.hostname,
  };
}

function output(byte = 23, length = 32): ArrayBuffer {
  return new Uint8Array(length).fill(byte).buffer;
}

function credential(prf?: PrfAnswer, id: Uint8Array = slot().credentialId) {
  return {
    id: 'AxEdKQ',
    type: 'public-key',
    rawId: new Uint8Array(id).buffer,
    getClientExtensionResults: () => (prf ? { prf } : {}),
  };
}

function browser(credentials = new CredentialsDouble()): PasskeyBrowser {
  return {
    credentials,
    PublicKeyCredential: {
      isUserVerifyingPlatformAuthenticatorAvailable: async () => true,
      getClientCapabilities: async () => ({ 'extension:prf': true }),
    },
  };
}

function firstInput(extensions: AuthenticationExtensionsClientInputs | undefined): Uint8Array {
  const prf = extensions as AuthenticationExtensionsClientInputs & {
    prf: { eval: { first: Uint8Array<ArrayBuffer> } };
  };
  expect(prf).toBeDefined();
  expect(prf.prf).toBeDefined();
  expect(Object.keys(prf.prf)).toEqual(['eval']);
  expect(Object.keys(prf.prf.eval)).toEqual(['first']);
  return prf.prf.eval.first;
}

function expectFailure<T>(result: PasskeyResult<T>, code: PasskeyErrorCode): void {
  expect(result).toEqual({ ok: false, code });
  expect(result).not.toHaveProperty('value');
}

async function passkey_support_needs_a_platform_authenticator_with_user_verification() {
  expect(await devicePasskeySupport({})).toBe(false);
  expect(await isPasskeySupported({})).toBe(false);
  expect(await isPasskeySupported({ credentials: new CredentialsDouble() })).toBe(false);
  expect(
    await isPasskeySupported({
      PublicKeyCredential: browser().PublicKeyCredential,
    })
  ).toBe(false);
  expect(
    await isPasskeySupported({
      ...browser(),
      PublicKeyCredential: {
        isUserVerifyingPlatformAuthenticatorAvailable: async () => false,
      },
    })
  ).toBe(false);
  expect(
    await isPasskeySupported({
      ...browser(),
      PublicKeyCredential: {
        isUserVerifyingPlatformAuthenticatorAvailable: async () => true,
        getClientCapabilities: async () => ({ 'extension:prf': false }),
      },
    })
  ).toBe(false);
  expect(
    await isPasskeySupported({
      ...browser(),
      PublicKeyCredential: {
        isUserVerifyingPlatformAuthenticatorAvailable: async () => true,
      },
    })
  ).toBe(true);
  expect(
    await isPasskeySupported({
      ...browser(),
      PublicKeyCredential: {
        isUserVerifyingPlatformAuthenticatorAvailable: async () => true,
        getClientCapabilities: async () => ({}),
      },
    })
  ).toBe(true);
  const supported = browser();
  expect(await isPasskeySupported(supported)).toBe(true);
  expect(await devicePasskeySupport(supported)).toBe(true);
  expect((supported.credentials as CredentialsDouble).createCalls).toEqual([]);
  expect((supported.credentials as CredentialsDouble).getCalls).toEqual([]);
  expect(
    await isPasskeySupported({
      ...browser(),
      PublicKeyCredential: {
        isUserVerifyingPlatformAuthenticatorAvailable: async () => {
          throw new DOMException('Platform unavailable', 'SecurityError');
        },
      },
    })
  ).toBe(false);
}

async function passkey_enrolment_asks_for_the_platform_authenticator_user_verification_and_prf() {
  const first = output();
  const credentials = new CredentialsDouble(async () =>
    credential({ enabled: true, results: { first } })
  );
  const result = await enrolPasskey(browser(credentials), enrollmentOptions);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.code);
  expect(credentials.createCalls).toHaveLength(1);
  expect(credentials.getCalls).toHaveLength(0);
  const options = credentials.createCalls[0].publicKey!;
  expect(options.rp).toEqual({ name: 'Paxeer Wallet', id: 'wallet.example' });
  expect(options.user.name).toBe(enrollmentOptions.displayLabel);
  expect(options.user.displayName).toBe(enrollmentOptions.displayLabel);
  expect(options.user.id).toBeInstanceOf(Uint8Array);
  expect(options.user.id.byteLength).toBe(16);
  expect(options.challenge).toBeInstanceOf(Uint8Array);
  expect(options.challenge.byteLength).toBe(32);
  expect(options.pubKeyCredParams).toEqual([
    { type: 'public-key', alg: -7 },
    { type: 'public-key', alg: -257 },
  ]);
  expect(options.authenticatorSelection).toEqual({
    authenticatorAttachment: 'platform',
    userVerification: 'required',
    residentKey: 'preferred',
  });
  expect(options.attestation).toBe('none');
  const salt = firstInput(options.extensions);
  expect(salt).toBeInstanceOf(Uint8Array);
  expect(salt.byteLength).toBe(32);
  expect(result.value.salt).toEqual(salt);
  expect(result.value.credentialId).toEqual(slot().credentialId);
  expect(result.value.rpId).toBe(enrollmentOptions.hostname);
  expect(result.value.key.byteLength).toBe(32);
  expect(new Uint8Array(first)).toEqual(new Uint8Array(32));

  const another = await enrolPasskey(browser(credentials), enrollmentOptions);
  expect(another.ok).toBe(true);
  const nextOptions = credentials.createCalls[1].publicKey!;
  expect(nextOptions.user.id).not.toEqual(options.user.id);
  expect(nextOptions.challenge).not.toEqual(options.challenge);
  expect(firstInput(nextOptions.extensions)).not.toEqual(salt);
}

async function passkey_enrolment_without_the_prf_answer_keeps_nothing() {
  const disabledOutput = output();
  for (const answer of [
    undefined,
    {},
    { enabled: false },
    { enabled: false, results: { first: disabledOutput } },
  ]) {
    const credentials = new CredentialsDouble(async () => credential(answer));
    expectFailure(
      await enrolPasskey(browser(credentials), enrollmentOptions),
      'PRF_UNAVAILABLE'
    );
    expect(credentials.createCalls).toHaveLength(1);
    expect(credentials.getCalls).toHaveLength(0);
  }
  expect(new Uint8Array(disabledOutput)).toEqual(new Uint8Array(32));

  for (const answer of [undefined, {}, { enabled: true }]) {
    const credentials = new CredentialsDouble(
      async () => credential({ enabled: true }),
      async () => credential(answer)
    );
    expectFailure(
      await enrolPasskey(browser(credentials), enrollmentOptions),
      'PRF_UNAVAILABLE'
    );
    expect(credentials.createCalls).toHaveLength(1);
    expect(credentials.getCalls).toHaveLength(1);
  }

  for (const length of [0, 31, 33]) {
    const first = output(23, length);
    const credentials = new CredentialsDouble(async () =>
      credential({ enabled: true, results: { first } })
    );
    expectFailure(
      await enrolPasskey(browser(credentials), enrollmentOptions),
      'PRF_UNAVAILABLE'
    );
    expect(new Uint8Array(first)).toEqual(new Uint8Array(length));
    expect(credentials.getCalls).toHaveLength(0);
  }
}

async function passkey_key_comes_from_the_prf_output_and_changes_with_the_salt() {
  const inputs: ArrayBuffer[] = [];
  const credentials = new CredentialsDouble(undefined, async () => {
    const first = output();
    inputs.push(first);
    return credential({ results: { first } });
  });
  const target = slot();
  const first = await unlockPasskey(browser(credentials), target);
  const same = await unlockPasskey(browser(credentials), target);
  const changedSalt = await unlockPasskey(browser(credentials), {
    ...target,
    salt: new Uint8Array(32).fill(8),
  });
  const changedOutput = await unlockPasskey(
    browser(
      new CredentialsDouble(undefined, async () =>
        credential({ results: { first: output(24) } })
      )
    ),
    target
  );
  expect(first.ok && same.ok && changedSalt.ok && changedOutput.ok).toBe(true);
  if (!first.ok || !same.ok || !changedSalt.ok || !changedOutput.ok) {
    throw new Error('Key derivation required');
  }
  const expected = new Uint8Array(
    hkdfSync(
      'sha256',
      new Uint8Array(output()),
      target.salt,
      'paxeer-wallet/v2/passkey-slot',
      32
    )
  );
  expect(first.value).toEqual(expected);
  expect(same.value).toEqual(expected);
  expect(same.value).not.toBe(first.value);
  expect(changedSalt.value).not.toEqual(first.value);
  expect(changedOutput.value).not.toEqual(first.value);
  expect(first.value).not.toEqual(new Uint8Array(output()));
  for (const input of inputs) expect(new Uint8Array(input)).toEqual(new Uint8Array(32));
  expect(target.salt).toEqual(new Uint8Array(32).fill(7));

  const sealKey = await crypto.subtle.importKey('raw', first.value, 'AES-GCM', false, [
    'encrypt',
  ]);
  const openKey = await crypto.subtle.importKey('raw', same.value, 'AES-GCM', false, [
    'decrypt',
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode('Sealed wallet slot');
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, sealKey, plaintext);
  expect(
    new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, openKey, sealed))
  ).toEqual(plaintext);
  const wrongKey = await crypto.subtle.importKey('raw', changedSalt.value, 'AES-GCM', false, [
    'decrypt',
  ]);
  await expect(
    crypto.subtle.decrypt({ name: 'AES-GCM', iv }, wrongKey, sealed)
  ).rejects.toThrow();

  const second = output(47);
  const fallbackOutput = output();
  const fallback = new CredentialsDouble(
    async () => credential({ enabled: true }),
    async () => credential({ results: { first: fallbackOutput, second } })
  );
  const enrolled = await enrolPasskey(browser(fallback), enrollmentOptions);
  expect(enrolled.ok).toBe(true);
  if (!enrolled.ok) throw new Error(enrolled.code);
  expect(fallback.createCalls).toHaveLength(1);
  expect(fallback.getCalls).toHaveLength(1);
  expect(enrolled.value.key).toEqual(
    new Uint8Array(
      hkdfSync(
        'sha256',
        new Uint8Array(output()),
        enrolled.value.salt,
        'paxeer-wallet/v2/passkey-slot',
        32
      )
    )
  );
  expect(new Uint8Array(fallbackOutput)).toEqual(new Uint8Array(32));
  expect(new Uint8Array(second)).toEqual(new Uint8Array(32));
  expect(firstInput(fallback.getCalls[0].publicKey!.extensions)).toEqual(enrolled.value.salt);
}

async function passkey_request_names_only_the_one_credential_of_the_slot() {
  const credentials = new CredentialsDouble(undefined, async () =>
    credential({ results: { first: output() } })
  );
  const target = slot();
  expect((await unlockPasskey(browser(credentials), target)).ok).toBe(true);
  expect((await unlockPasskey(browser(credentials), target)).ok).toBe(true);
  expect(credentials.createCalls).toHaveLength(0);
  expect(credentials.getCalls).toHaveLength(2);
  const options = credentials.getCalls[0].publicKey!;
  expect(options.allowCredentials).toEqual([{ type: 'public-key', id: target.credentialId }]);
  expect(options.userVerification).toBe('required');
  expect(options.rpId).toBe(target.rpId);
  expect(options.challenge.byteLength).toBe(32);
  expect(options.challenge).not.toEqual(credentials.getCalls[1].publicKey!.challenge);
  expect(firstInput(options.extensions)).toEqual(target.salt);
  expect(firstInput(options.extensions)).not.toBe(target.salt);
  expect(options.allowCredentials![0].id).not.toBe(target.credentialId);

  const wrongOutput = output();
  const wrongCredential = new CredentialsDouble(undefined, async () =>
    credential({ results: { first: wrongOutput } }, new Uint8Array([99]))
  );
  expectFailure(await unlockPasskey(browser(wrongCredential), target), 'REFUSED');
  expect(new Uint8Array(wrongOutput)).toEqual(new Uint8Array(32));

  const missingOutput = new CredentialsDouble(undefined, async () => credential());
  expectFailure(await unlockPasskey(browser(missingOutput), target), 'PRF_UNAVAILABLE');
  for (const invalid of [
    { ...target, salt: new Uint8Array(31) },
    { ...target, credentialId: new Uint8Array() },
    { ...target, rpId: '' },
  ]) {
    const unused = new CredentialsDouble();
    expectFailure(await unlockPasskey(browser(unused), invalid), 'REFUSED');
    expect(unused.getCalls).toHaveLength(0);
  }
}

async function passkey_cancel_and_refusal_end_with_a_code_and_no_value() {
  for (const [name, code] of [
    ['AbortError', 'CANCELLED'],
    ['NotAllowedError', 'CANCELLED'],
    ['SecurityError', 'REFUSED'],
    ['NotSupportedError', 'REFUSED'],
    ['ConstraintError', 'REFUSED'],
    ['UnknownError', 'REFUSED'],
  ] as const) {
    const refusal = async () => {
      throw new DOMException('Private ceremony details', name);
    };
    const credentials = new CredentialsDouble(refusal, refusal);
    expectFailure(await enrolPasskey(browser(credentials), enrollmentOptions), code);
    expectFailure(await unlockPasskey(browser(credentials), slot()), code);
    const fallback = new CredentialsDouble(async () => credential({ enabled: true }), refusal);
    expectFailure(await enrolPasskey(browser(fallback), enrollmentOptions), code);
  }
  const refused = browser(new CredentialsDouble());
  expectFailure(await enrolPasskey(refused, enrollmentOptions), 'REFUSED');
  expectFailure(await unlockPasskey(refused, slot()), 'REFUSED');
  expectFailure(await enrolPasskey({}, enrollmentOptions), 'UNAVAILABLE');
  expectFailure(await unlockPasskey({}, slot()), 'UNAVAILABLE');
  const credentials = new CredentialsDouble();
  const unavailable: PasskeyBrowser = {
    ...browser(credentials),
    PublicKeyCredential: {
      isUserVerifyingPlatformAuthenticatorAvailable: async () => true,
      getClientCapabilities: async () => ({ 'extension:prf': false }),
    },
  };
  expectFailure(await enrolPasskey(unavailable, enrollmentOptions), 'PRF_UNAVAILABLE');
  expectFailure(await unlockPasskey(unavailable, slot()), 'PRF_UNAVAILABLE');
  expect(credentials.createCalls).toHaveLength(0);
  expect(credentials.getCalls).toHaveLength(0);
}

async function passkey_module_asks_for_no_attestation_and_calls_no_network() {
  const source = readFileSync(new URL('./passkey.ts', import.meta.url), 'utf8');
  expect(source).toMatch(/attestation:\s*'none'/);
  expect(source).toMatch(/no relying party verifies its response/);
  expect(source).not.toMatch(/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\b/);
  expect(source).not.toMatch(/\b(?:console|localStorage|sessionStorage|indexedDB)\b/);
  expect(source).not.toMatch(/^\s*import\s/m);
  expect(source).not.toMatch(/\b(?:navigator|document|window|setTimeout|setInterval|Date)\b/);
  const credentials = new CredentialsDouble(async () =>
    credential({ enabled: true, results: { first: output() } })
  );
  expect((await enrolPasskey(browser(credentials), enrollmentOptions)).ok).toBe(true);
  expect(credentials.createCalls[0].publicKey!.attestation).toBe('none');
}

test(
  passkey_support_needs_a_platform_authenticator_with_user_verification.name,
  passkey_support_needs_a_platform_authenticator_with_user_verification
);
test(
  passkey_enrolment_asks_for_the_platform_authenticator_user_verification_and_prf.name,
  passkey_enrolment_asks_for_the_platform_authenticator_user_verification_and_prf
);
test(
  passkey_enrolment_without_the_prf_answer_keeps_nothing.name,
  passkey_enrolment_without_the_prf_answer_keeps_nothing
);
test(
  passkey_key_comes_from_the_prf_output_and_changes_with_the_salt.name,
  passkey_key_comes_from_the_prf_output_and_changes_with_the_salt
);
test(
  passkey_request_names_only_the_one_credential_of_the_slot.name,
  passkey_request_names_only_the_one_credential_of_the_slot
);
test(
  passkey_cancel_and_refusal_end_with_a_code_and_no_value.name,
  passkey_cancel_and_refusal_end_with_a_code_and_no_value
);
test(
  passkey_module_asks_for_no_attestation_and_calls_no_network.name,
  passkey_module_asks_for_no_attestation_and_calls_no_network
);
