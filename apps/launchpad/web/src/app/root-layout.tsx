import { compactRequest } from './public-viewport';
import type { ReactNode } from 'react';
import { PublicHydration } from '@/core/market/public-hydration';
import { publicReads, publicState, startMetrics, startTraders } from './public-reads';
import { getPaxeerRpcUrls } from '@/core/rpc';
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
  const reads = publicReads(backendOrigins());
  // The footer is a sibling of the page and can mount before its queries stream in.
  startMetrics(reads);
  if (!await compactRequest(768)) startTraders(reads);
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
  const { data, gateway, metadata, pnl, stats, livestream } = backendOrigins();
  const connections = new Set([data, gateway, metadata, pnl, stats, livestream, ...getPaxeerRpcUrls()]
    .flatMap(base => base ? [new URL(base).origin] : []));
  const hdrs = await headers();
  const cookie = hdrs.get('cookie') ?? '';
  const config = createWagmiConfig();
  const storage = privateFixtureProfileInput === undefined ? config.storage : createStorage({ key: PRIVATE_FIXTURE_WAGMI_STORAGE_KEY, storage: cookieStorage });
  const wagmiInitialState = cookieToInitialState({ ...config, storage }, cookie);

  return (
    <html lang="en" data-color-mode={defaultMode} data-color-mode-default={defaultMode} suppressHydrationWarning>
      <head>
        {[...connections].map(origin => <link key={origin} rel="preconnect" href={origin} crossOrigin="anonymous" />)}
        <script dangerouslySetInnerHTML={{ __html: colorModeScript(defaultMode) }} />
      </head>
      <body className="bg-canvas text-text">
        <ColorModeSync />
        <PlatformRulesModal />
        <CookieBanner />
        <AppProviders wagmiInitialState={wagmiInitialState} privateFixtureProfileInput={privateFixtureProfileInput}>
          <PublicHydration state={publicState(reads.client)}>
            <AppShell>{children}</AppShell>
          </PublicHydration>
        </AppProviders>
      </body>
    </html>
  );
}
