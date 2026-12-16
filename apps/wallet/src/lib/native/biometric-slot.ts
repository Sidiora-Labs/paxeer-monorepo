import type { VaultProof } from '@/lib/wallet/v2/vault';
import { withPlatformSecret, type PaxeerNativePlugin } from './bridge';

export interface BiometricWallet {
  checkProof(proof: VaultProof): Promise<void>;
  addLocalExternalSecret(proof: VaultProof, secret: Uint8Array): Promise<void>;
  removeLocalExternalSecret(proof: VaultProof): Promise<void>;
}

export async function addBiometricSlot(
  plugin: PaxeerNativePlugin,
  wallet: BiometricWallet,
  proof: VaultProof,
  reason: string
): Promise<void> {
  await wallet.checkProof(proof);
  const { created } = await plugin.vaultKey.create();
  try {
    await withPlatformSecret(plugin, reason, (secret) =>
      wallet.addLocalExternalSecret(proof, secret)
    );
  } catch (error) {
    // A pre-existing key may still protect a slot; never remove it on a failed enrollment.
    if (created) await plugin.vaultKey.remove();
    throw error;
  }
}

export async function removeBiometricSlot(
  plugin: PaxeerNativePlugin,
  wallet: BiometricWallet,
  proof: VaultProof
): Promise<void> {
  await wallet.removeLocalExternalSecret(proof);
  await plugin.vaultKey.remove();
}
