'use client';

import { ApprovedWalletProvider } from '@/wallet/approval/ApprovalHost';
import { PWAProvider } from '@/providers/PWAProvider';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { ShellWidget } from '@/widgets/shell';
import { SplashScreen } from '@/components/SplashScreen';
import {
  InstallBanner,
  NotificationPrompt,
  FloatingAppIcon,
  UpdateBanner,
  OfflineIndicator,
} from '@/components/pwa/PWAComponents';

export default function Page() {
  return (
    <SplashScreen>
      <LocaleProvider>
        <PWAProvider>
          <ApprovedWalletProvider>
            <ShellWidget />
          </ApprovedWalletProvider>
          <InstallBanner />
          <NotificationPrompt />
          <FloatingAppIcon />
          <UpdateBanner />
          <OfflineIndicator />
        </PWAProvider>
      </LocaleProvider>
    </SplashScreen>
  );
}
