interface PrfInputs {
  eval: { first: BufferSource };
}

interface PrfOutputs {
  enabled?: boolean;
  results?: { first: ArrayBuffer; second?: ArrayBuffer };
}

export interface PasskeyBrowser {
  credentials?: Pick<CredentialsContainer, 'create' | 'get'>;
  PublicKeyCredential?: {
    isUserVerifyingPlatformAuthenticatorAvailable(): Promise<boolean>;
    getClientCapabilities?(): Promise<Record<string, boolean>>;
  };
}

export type PasskeyErrorCode = 'CANCELLED' | 'REFUSED' | 'UNAVAILABLE' | 'PRF_UNAVAILABLE';

export type PasskeyResult<T> = { ok: true; value: T } | { ok: false; code: PasskeyErrorCode };

export interface PasskeySlot {
  credentialId: Uint8Array;
  salt: Uint8Array;
  rpId: string;
}

export interface PasskeyEnrollment extends PasskeySlot {
  key: Uint8Array<ArrayBuffer>;
}

export interface PasskeyEnrollmentOptions {
  rpName: string;
  hostname: string;
  displayLabel: string;
}

type PrfCredential = Credential & {
  rawId: ArrayBuffer;
  getClientExtensionResults(): AuthenticationExtensionsClientOutputs & {
    prf?: PrfOutputs;
  };
};

const KEY_INFO = new TextEncoder().encode('paxeer-wallet/v2/passkey-slot');

export function createPasskey(crypto: Crypto, requireCapabilities = true) {
  function failure(code: PasskeyErrorCode): {
    ok: false;
    code: PasskeyErrorCode;
  } {
    return { ok: false, code };
  }

  function errorCode(error: unknown): PasskeyErrorCode {
    if (
      typeof error === 'object' &&
      error !== null &&
      'name' in error &&
      (error.name === 'AbortError' || error.name === 'NotAllowedError')
    ) {
      return 'CANCELLED';
    }
    return 'REFUSED';
  }

  async function availability(browser: PasskeyBrowser): Promise<PasskeyErrorCode | undefined> {
    const capabilities = browser.PublicKeyCredential;
    if (
      !browser.credentials ||
      typeof browser.credentials.create !== 'function' ||
      typeof browser.credentials.get !== 'function' ||
      (requireCapabilities && !capabilities) ||
      (capabilities &&
        typeof capabilities.isUserVerifyingPlatformAuthenticatorAvailable !== 'function')
    ) {
      return 'UNAVAILABLE';
    }
    try {
      if (
        capabilities &&
        !(await capabilities.isUserVerifyingPlatformAuthenticatorAvailable())
      ) {
        return 'UNAVAILABLE';
      }
      if (capabilities?.getClientCapabilities) {
        const supported = await capabilities.getClientCapabilities();
        if (supported['extension:prf'] === false) return 'PRF_UNAVAILABLE';
      }
      return undefined;
    } catch (error) {
      return errorCode(error);
    }
  }

  async function isPasskeySupported(browser: PasskeyBrowser): Promise<boolean> {
    return devicePasskeySupport(browser);
  }

  async function devicePasskeySupport(browser: PasskeyBrowser): Promise<boolean> {
    return (await availability(browser)) === undefined;
  }

  function isPrfCredential(credential: Credential | null): credential is PrfCredential {
    return (
      credential !== null &&
      credential.type === 'public-key' &&
      'rawId' in credential &&
      credential.rawId instanceof ArrayBuffer &&
      credential.rawId.byteLength > 0 &&
      'getClientExtensionResults' in credential &&
      typeof credential.getClientExtensionResults === 'function'
    );
  }

  function clearOutput(prf: PrfOutputs | undefined): void {
    if (prf?.results) {
      new Uint8Array(prf.results.first).fill(0);
      if (prf.results.second) new Uint8Array(prf.results.second).fill(0);
    }
  }

  async function deriveSlotKey(
    prf: PrfOutputs | undefined,
    salt: Uint8Array<ArrayBuffer>
  ): Promise<PasskeyResult<Uint8Array<ArrayBuffer>>> {
    try {
      if (!prf?.results || prf.results.first.byteLength !== 32) {
        return failure('PRF_UNAVAILABLE');
      }
      const material = await crypto.subtle.importKey('raw', prf.results.first, 'HKDF', false, [
        'deriveBits',
      ]);
      const bits = await crypto.subtle.deriveBits(
        { name: 'HKDF', hash: 'SHA-256', salt, info: KEY_INFO },
        material,
        256
      );
      return { ok: true, value: new Uint8Array(bits) };
    } finally {
      clearOutput(prf);
    }
  }

  async function requestSlotKey(
    credentials: Pick<CredentialsContainer, 'get'>,
    slot: PasskeySlot
  ): Promise<PasskeyResult<Uint8Array<ArrayBuffer>>> {
    const credentialId = new Uint8Array(slot.credentialId);
    const salt = new Uint8Array(slot.salt);
    if (credentialId.length === 0 || salt.length !== 32 || !slot.rpId)
      return failure('REFUSED');
    const extensions: AuthenticationExtensionsClientInputs & {
      prf: PrfInputs;
    } = {
      prf: { eval: { first: salt } },
    };
    const credential = await credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rpId: slot.rpId,
        allowCredentials: [{ type: 'public-key', id: credentialId }],
        userVerification: 'required',
        extensions,
      },
    });
    if (!isPrfCredential(credential)) return failure('REFUSED');
    const prf = credential.getClientExtensionResults().prf;
    const receivedId = new Uint8Array(credential.rawId);
    if (
      receivedId.length !== credentialId.length ||
      !receivedId.every((byte, index) => byte === credentialId[index])
    ) {
      clearOutput(prf);
      return failure('REFUSED');
    }
    return deriveSlotKey(prf, salt);
  }

  async function enrolPasskey(
    browser: PasskeyBrowser,
    options: PasskeyEnrollmentOptions
  ): Promise<PasskeyResult<PasskeyEnrollment>> {
    try {
      const unavailable = await availability(browser);
      if (unavailable) return failure(unavailable);
      const credentials = browser.credentials;
      if (!credentials) return failure('UNAVAILABLE');
      const salt = crypto.getRandomValues(new Uint8Array(32));
      const extensions: AuthenticationExtensionsClientInputs & {
        prf: PrfInputs;
      } = {
        prf: { eval: { first: salt } },
      };
      // The ceremony is used only on this device; no relying party verifies its response.
      const credential = await credentials.create({
        publicKey: {
          rp: { name: options.rpName, id: options.hostname },
          user: {
            id: crypto.getRandomValues(new Uint8Array(16)),
            name: options.displayLabel,
            displayName: options.displayLabel,
          },
          challenge: crypto.getRandomValues(new Uint8Array(32)),
          pubKeyCredParams: [
            { type: 'public-key', alg: -7 },
            { type: 'public-key', alg: -257 },
          ],
          authenticatorSelection: {
            authenticatorAttachment: 'platform',
            userVerification: 'required',
            residentKey: 'preferred',
          },
          attestation: 'none',
          extensions,
        },
      });
      if (!isPrfCredential(credential)) return failure('REFUSED');
      const prf = credential.getClientExtensionResults().prf;
      if (prf?.enabled !== true) {
        clearOutput(prf);
        return failure('PRF_UNAVAILABLE');
      }
      const slot: PasskeySlot = {
        credentialId: new Uint8Array(credential.rawId.slice(0)),
        salt,
        rpId: options.hostname,
      };
      const key = prf.results
        ? await deriveSlotKey(prf, salt)
        : await requestSlotKey(credentials, slot);
      if (!key.ok) return key;
      return { ok: true, value: { ...slot, key: key.value } };
    } catch (error) {
      return failure(errorCode(error));
    }
  }

  async function unlockPasskey(
    browser: PasskeyBrowser,
    slot: PasskeySlot
  ): Promise<PasskeyResult<Uint8Array<ArrayBuffer>>> {
    try {
      const unavailable = await availability(browser);
      if (unavailable) return failure(unavailable);
      if (!browser.credentials) return failure('UNAVAILABLE');
      return await requestSlotKey(browser.credentials, slot);
    } catch (error) {
      return failure(errorCode(error));
    }
  }

  return {
    isPasskeySupported,
    devicePasskeySupport,
    enrolPasskey,
    unlockPasskey,
  };
}
export {
  isPasskeySupported,
  devicePasskeySupport,
  enrolPasskey,
  unlockPasskey,
} from './ports.js';
