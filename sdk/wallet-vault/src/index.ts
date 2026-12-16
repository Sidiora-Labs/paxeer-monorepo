export * from './account.js';
export * from './accounts.js';
export * from './passkey.js';
export * from './phrase.js';
export * from './pin.js';
export * from './provider.js';
export * from './seal.js';
export * from './session.js';
export * from './session-browser.js';
export * from './session-keep.js';
export * from './store.js';
export * from './vault.js';
export * from './ports.js';
export * from './slot-external.js';

import { createPasskey } from './passkey.js';
import { vaultClock, type OpenVaultPorts } from './ports.js';
import type { LocalProviderOptions } from './provider.js';
import { createKeptSession } from './session-keep.js';
import { SESSION_CHANNEL_NAME } from './session-browser.js';
import { createBrowserStore } from './store.js';
import { createVault } from './vault.js';

export async function openVault(ports: OpenVaultPorts) {
  const clock = vaultClock(ports.clock);
  const store = await createBrowserStore(ports.indexedDB);
  const kept = createKeptSession({
    store,
    crypto: ports.crypto,
    clock,
    idleMinutes: ports.idleMinutes,
    channel: ports.broadcast?.(SESSION_CHANNEL_NAME),
  });
  const unavailable = async (): Promise<never> => {
    throw new Error('RPC_UNAVAILABLE');
  };
  const vault = createVault({
    store,
    session: kept.session,
    crypto: ports.crypto,
    keepSession: true,
    beforeOperation: kept.beforeOperation,
    afterOperation: kept.persist,
    passkey: createPasskey(ports.crypto, false),
    browser: {
      credentials: ports.credentials,
      PublicKeyCredential: ports.PublicKeyCredential,
    },
    enrollment: {
      rpName: 'Paxeer Wallet',
      hostname: ports.hostname,
      displayLabel: 'Device wallet',
    },
    clock: () => clock.now(),
    read: ports.read ?? unavailable,
    fee: ports.fee ?? unavailable,
    chainId: ports.chainId ?? 125,
    confirm: () => false,
  });
  await kept.restore();
  return {
    ...vault,
    unlock(proof: { pin: string } | { passkey: true } | { externalSecret: Uint8Array }) {
      if ('pin' in proof) return vault.unlockPin(proof.pin);
      if ('externalSecret' in proof) return vault.unlockExternalSecret(proof.externalSecret);
      return vault.unlockPasskey();
    },
    lock: kept.lock,
    prove: vault.checkProof,
    reveal: vault.showSecret,
    accounts: async () => (await vault.state()).accounts,
    derive: vault.deriveNext,
    provider(accountId: string, confirm: NonNullable<LocalProviderOptions['confirm']>) {
      return vault.provider(accountId, { confirm });
    },
    activity: kept.activity,
    setIdleMinutes: kept.setIdleMinutes,
    close: kept.close,
  };
}
