import { getPaxeerRpcUrl } from '@/core/rpc';
import { chartHints } from '@/widgets/trading/chart-scripts';
import { Suspense, type ReactNode } from 'react';
import { ReferralCapture } from '@/core/referrals/arrival';
import { recoveryScript } from '@/core/wallet-sdk/early-refresh';
import { gatewayUrl, pnlApiUrl } from '@/core/sdk-config';
import { headers } from 'next/headers';
import { colorModeScript, deploymentColorMode } from '@/core/app-foundation/color-mode';
import { ColorModeSync } from '@/core/app-foundation/use-color-mode';
import { BackendConfigurationError } from '@/ui/shared/backend-configuration-error';
import { backendConfigurationProblems, backendOrigins } from '@/core/backend-origins';

export default async function RootLayout({ children }: { children: ReactNode }) {
  const defaultMode = deploymentColorMode();
  const NEXT_PUBLIC_PRIVATE_QUALIFICATION_AUTHORITY_PROFILE = process.env.NEXT_PUBLIC_PRIVATE_QUALIFICATION_AUTHORITY_PROFILE;
  const privateFixtureProfileInput = NEXT_PUBLIC_PRIVATE_QUALIFICATION_AUTHORITY_PROFILE;
  // A production build without its backend origins renders one explicit error
  // state and mounts nothing that would contact a backend (no fallback host).
  const configurationProblems = backendConfigurationProblems();
  if (configurationProblems.length > 0) {
    console.error(`[sidiora] backend origins are not configured: ${configurationProblems.map(problem => problem.message).join('; ')}`);
    return (
      <html lang="en" data-color-mode={defaultMode} data-color-mode-default={defaultMode} suppressHydrationWarning>
        <head>
          <script dangerouslySetInnerHTML={{ __html: colorModeScript(defaultMode) }} />
        </head>
        <body className="bg-canvas text-text">
          <ColorModeSync />
          <BackendConfigurationError problems={configurationProblems} />
        </body>
      </html>
    );
  }
  const [
    { cookieStorage, cookieToInitialState, createStorage },
    { createWagmiConfig },
    { default: AppProviders },
    { PRIVATE_FIXTURE_WAGMI_STORAGE_KEY },
    { default: AppShell },
    { default: PlatformRulesModal },
    { default: CookieBanner },
  ] = await Promise.all([
    import('wagmi'),
    import('@/core/wagmi-config'),
    import('@/ui/providers/app-providers'),
    import('@/core/network/deployment'),
    import('@/shell/app-shell'),
    import('@/ui/shared/platform-rules-modal'),
    import('@/ui/shared/cookie-banner'),
  ]);
  const { data, gateway, stats } = backendOrigins();
  const connections = new Set([data, gateway, stats, getPaxeerRpcUrl()]);
  const hdrs = await headers();
  const cookie = hdrs.get('cookie') ?? '';
  const config = createWagmiConfig();
  const storage = privateFixtureProfileInput === undefined ? config.storage : createStorage({ key: PRIVATE_FIXTURE_WAGMI_STORAGE_KEY, storage: cookieStorage });
  const wagmiInitialState = cookieToInitialState({ ...config, storage }, cookie);

  const connection = wagmiInitialState?.current ? wagmiInitialState.connections.get(wagmiInitialState.current) : undefined;
  const hasSession = /(?:^|;\s*)__Host-kindle_csrf=[a-f0-9]{64}(?:;|$)/i.test(cookie);
  const recoveringWallet = hasSession && connection?.chainId === 125 && /^0x[0-9a-f]{40}$/i.test(connection.accounts[0])
    ? connection.accounts[0] : undefined;
  const recovery = hasSession ? recoveryScript(recoveringWallet, {
    portfolio: pnlApiUrl('/v3/me/portfolio?limit=50'),
    history: pnlApiUrl('/v2/me/portfolio/history'),
    links: gatewayUrl('/v2/me/wallet-links'),
    rewards: pnlApiUrl('/v2/me/rewards?limit=50'),
  }) : '';

  return (
    <html lang="en" data-color-mode={defaultMode} data-color-mode-default={defaultMode} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: chartHints }} />
        {recovery && <script dangerouslySetInnerHTML={{ __html: recovery }} />}
        {[...connections].map(origin => origin && (
          <link key={origin} rel="preconnect" href={origin} crossOrigin="anonymous" />
        ))}
        <script dangerouslySetInnerHTML={{ __html: colorModeScript(defaultMode) }} />
      </head>
      <body className="bg-canvas text-text">
        <ColorModeSync />
        <Suspense fallback={null}><ReferralCapture /></Suspense>
        <PlatformRulesModal />
        <CookieBanner />
        <AppProviders recoveringWallet={recoveringWallet} wagmiInitialState={wagmiInitialState} privateFixtureProfileInput={privateFixtureProfileInput}>
          <AppShell>
            {children}
          </AppShell>
        </AppProviders>
      </body>
    </html>
  );
}
