import { useLayoutEffect, useRef } from 'react';
import { useToast } from '@/components/ui/use-toast';
import type { LocalWalletEnvironment } from '@/lib/wallet/local';
import { recentRecipientsRepository } from '@/platform/storage/repositories';
import { LocaleProvider, useLocale } from '@/providers/LocaleProvider';
import { KonstaRoot } from '@/theme/KonstaRoot';
import { WalletProvider, useWallet, type WalletContextValue } from '@/wallet/WalletProvider';
import { ProofHost } from '@/widgets/lock';
import { FrameContext } from '@/widgets/shell/context';
import { OPEN_CONFIG } from '@/widgets/shell/navigator';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { useShell, useShellChrome } from '@/widgets/shell/useShell';
import { securityShellPages } from './shell-route';

export interface SecurityCaseApi {
  wallet: WalletContextValue;
  shell: ReturnType<typeof useShell>;
  locale: ReturnType<typeof useLocale>;
  recipients: typeof recentRecipientsRepository;
}

function SecurityCaseHost({ probe }: { probe(api: SecurityCaseApi): void }) {
  const wallet = useWallet();
  const shell = useShell();
  const locale = useLocale();
  const chrome = useShellChrome();
  const { toasts } = useToast();
  const scrollRef = useRef<HTMLDivElement>(null);
  const frames = shell.location.sheets.at(-1);
  const frame = frames?.at(-1);
  const page = frame && 'page' in frame.route ? frame.route.page : undefined;
  const Page = page ? securityShellPages[page] : undefined;
  useLayoutEffect(() => {
    probe({ wallet, shell, locale, recipients: recentRecipientsRepository });
  });
  return (
    <>
      <ProofHost />
      <p data-case-toast="">{toasts.map((toast) => toast.title)}</p>
      {frame && Page && (
        <FrameContext.Provider
          value={{
            id: frame.id,
            kind: 'sheet-page',
            isTop: true,
            sheetId: frames?.[0]?.id ?? null,
            route: frame.route,
            scrollRef,
          }}
        >
          <h1 data-case-title="">{chrome.headers[frame.id]?.title}</h1>
          <Page key={frame.id} route={frame.route} />
        </FrameContext.Provider>
      )}
    </>
  );
}

export function SecurityCaseTree({
  desktop = false,
  local,
  probe,
}: {
  desktop?: boolean;
  local: LocalWalletEnvironment;
  probe(api: SecurityCaseApi): void;
}) {
  return (
    <KonstaRoot>
      <LocaleProvider>
        <WalletProvider config={null} identity={null} local={local}>
          <ShellProvider config={OPEN_CONFIG} interface={desktop ? 'desktop' : 'phone'}>
            <SecurityCaseHost probe={probe} />
          </ShellProvider>
        </WalletProvider>
      </LocaleProvider>
    </KonstaRoot>
  );
}
