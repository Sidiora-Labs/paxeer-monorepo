export const VAULT_INDEX_VERSION = 2 as const;
export const VAULT_INDEX_KEY = 'vault-index';
export const secretItemKey = (secretId: string) => `vault-secret:${secretId}`;

export type SecretKind = 'phrase' | 'single-key';

export interface StoredSecret {
  readonly id: string;
  readonly kind: SecretKind;
  readonly fingerprint: string;
  readonly nextIndex: number;
  readonly words?: 12 | 24;
  readonly itemContext?: string;
  readonly createdAt: number;
}

export interface StoredAccount {
  readonly id: string;
  readonly secretId: string;
  readonly index: number;
  readonly address: string;
  readonly name: string;
  readonly hidden: boolean;
  readonly createdAt: number;
}

export interface VaultIndex {
  readonly version: typeof VAULT_INDEX_VERSION;
  readonly lockId: string;
  readonly secrets: readonly StoredSecret[];
  readonly accounts: readonly StoredAccount[];
  readonly activeId: string | null;
  readonly migratedFrom?: 1;
  readonly createdCount?: number;
}

export interface VaultAccountView {
  readonly id: string;
  readonly secretId: string;
  readonly kind: SecretKind;
  readonly index: number;
  readonly path: string | null;
  readonly address: string;
  readonly name: string;
  readonly hidden: boolean;
  readonly lastOfSecret: boolean;
}

export interface VaultState {
  readonly hasWallet: boolean;
  readonly accounts: readonly VaultAccountView[];
  readonly activeId: string | null;
  readonly address: string | null;
  readonly kind: SecretKind | null;
  readonly hasPasskey: boolean;
  readonly locked: boolean;
  readonly waitSeconds: number;
  readonly migrationError?: {
    readonly code: 'MIGRATION_FAILED';
    readonly cause: unknown;
  };
}
