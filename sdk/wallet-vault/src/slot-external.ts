import { createSeal, type LockRecord } from './seal.js';

export const EXTERNAL_SLOT_ID = 'external-secret';

export type ExternalSlotProof = { pin: string } | { id: string; key: Uint8Array };

export async function sealExternalSlot(
  crypto: Crypto,
  record: LockRecord,
  device: CryptoKey,
  proof: ExternalSlotProof,
  secret: Uint8Array
): Promise<LockRecord> {
  const key = externalSecret(secret);
  const seal = createSeal(crypto);
  try {
    const base = record.slots.some((slot) => slot.id === EXTERNAL_SLOT_ID)
      ? seal.removeKeySlot(record, EXTERNAL_SLOT_ID)
      : record;
    return 'pin' in proof
      ? await seal.addKeySlot(base, proof.pin, device, EXTERNAL_SLOT_ID, key)
      : await seal.addKeySlotWithKey(base, proof.id, proof.key, device, EXTERNAL_SLOT_ID, key);
  } finally {
    key.fill(0);
  }
}

export async function openExternalSlot(
  crypto: Crypto,
  record: LockRecord,
  device: CryptoKey,
  secret: Uint8Array
) {
  const key = externalSecret(secret);
  try {
    return await createSeal(crypto).openLockWithKey(record, EXTERNAL_SLOT_ID, key, device);
  } finally {
    key.fill(0);
  }
}

export function externalSecret(secret: Uint8Array): Uint8Array<ArrayBuffer> {
  if (!(secret instanceof Uint8Array) || secret.length !== 32) {
    throw new Error('EXTERNAL_SECRET_INVALID');
  }
  return new Uint8Array(secret);
}
