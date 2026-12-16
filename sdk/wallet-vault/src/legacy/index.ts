export { findLegacyWallet } from './find.js';
export { openLegacyWallet, disposeLegacySecret, withLegacyWallet } from './open.js';
export { LegacyWalletError, LEGACY_DATABASE, LEGACY_LOCAL_STORAGE_KEYS } from './format.js';
export type {
  AeadEnvelopeV1,
  PasswordKdfV1,
  PasswordKeySlotV1,
  VaultManifestV2,
  WalletPayloadV2,
  VaultAccountV2,
  LegacyVaultStorageRecord,
  LegacyPinRecord,
  LegacyCryptoJsWalletState,
  LegacyCryptoJsAccount,
  LegacyWalletRecord,
  LegacyVaultRecord,
  LegacyCryptoJsRecord,
  LegacySecret,
  LegacyWallet,
  LegacyAccount,
  LegacyWalletErrorCode,
  LegacyWalletDiscovery,
  LegacyWalletEnvironment,
} from './format.js';
