'use client';

import { getWagmiConfig } from '@/core/wagmi-config';
import { PaxeerProvider, usePaxeerOptional } from '@/core/wallet-sdk/embedded_sdk/embedded';
import SignInModal from '@/shell/sign-in-modal';
import WalletButton from '@/shell/wallet-button';

export function AccountDialog() {
  const embedded = usePaxeerOptional();
  return embedded ? <SignInModal /> : <PaxeerProvider><SignInModal /></PaxeerProvider>;
}

export { getWagmiConfig, PaxeerProvider, WalletButton };
