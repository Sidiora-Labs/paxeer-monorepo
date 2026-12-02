import type { AccountRef, Address, AppFailure, ChainId, HexData, MoneyAmount } from '../shared';

export interface PublicWalletSnapshot {
  readonly accounts: readonly AccountRef[];
  readonly activeAccount: AccountRef;
  readonly locked: boolean;
}

export interface TransferRequest {
  readonly to: Address;
  readonly amount: MoneyAmount;
  readonly data?: HexData;
}

export interface SubmittedTransfer {
  readonly chainId: ChainId;
  readonly transactionHash: HexData;
}

export interface ReceiveCapability {
  readonly getReceiveAddress: () => Promise<Address>;
}

export interface TransferCapability {
  readonly submitTransfer: (request: TransferRequest) => Promise<SubmittedTransfer>;
}

export interface ManagedCapabilities extends ReceiveCapability, TransferCapability {
  readonly signOut: () => Promise<void>;
}

export interface InjectedCapabilities extends ReceiveCapability, TransferCapability {
  readonly disconnect: () => Promise<void>;
}

export interface LocalCapabilities extends ReceiveCapability, TransferCapability {
  readonly lock: () => void;
}

export type CustodySession =
  | {
      readonly kind: 'managed';
      readonly identityId: string;
      readonly snapshot: PublicWalletSnapshot;
      readonly capabilities: ManagedCapabilities;
    }
  | {
      readonly kind: 'injected';
      readonly providerRdns: string;
      readonly snapshot: PublicWalletSnapshot;
      readonly capabilities: InjectedCapabilities;
    }
  | {
      readonly kind: 'local';
      readonly snapshot: PublicWalletSnapshot;
      readonly capabilities: LocalCapabilities;
    }
  | {
      readonly kind: 'locked';
      readonly requestedKind: 'managed';
      readonly snapshot: PublicWalletSnapshot;
      readonly capabilities: ReceiveCapability;
    }
  | {
      readonly kind: 'unavailable';
      readonly requestedKind: 'managed' | 'injected' | 'local';
      readonly failure: AppFailure;
    };

export function isActionableCustody(
  session: CustodySession
): session is Exclude<CustodySession, { kind: 'unavailable' | 'locked' }> {
  return session.kind !== 'unavailable' && session.kind !== 'locked' && !session.snapshot.locked;
}
