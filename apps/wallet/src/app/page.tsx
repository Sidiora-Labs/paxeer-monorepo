'use client';

import { ApprovedWalletProvider } from '@/wallet/approval/ApprovalHost';
import { ShellWidget } from '@/widgets/shell';
import { SplashScreen } from '@/components/SplashScreen';

export default function Page() {
  return (
    <SplashScreen>
      <ApprovedWalletProvider>
        <ShellWidget />
      </ApprovedWalletProvider>
    </SplashScreen>
  );
}
