'use client';

/**
 * The footer of the desktop interface: only what the wallet has to put there — Privacy, the
 * explorer, the version, the network word and "Install app" while the browser offers it.
 * `privacy-only` keeps the Privacy link alone. It needs no shell provider.
 */
import { ArrowUpRight } from 'lucide-react';
import { useActiveNetwork } from '@/components/NetworkSwitcher';
import { serializeRoute } from '@/domains/shell';
import { explorerUrl } from '@/lib/security/navigation';
import { Button } from '@/components/ui';
import { usePWA } from '@/providers/PWAProvider';
import { useDesktopCopy } from '@/widgets/shell/desktop/copy';
import { DESKTOP_VAR } from '@/widgets/shell/desktop/presentation';
import { FOOTER_LINK } from '@/widgets/shell/desktop/styles';
import { NetworkDot, useOnline } from './NetworkControl';
import { useNavigationCopy } from './items';
import packageInfo from '../../../package.json';

/** The wallet's version, as the package states it. */
export const WALLET_VERSION: string = packageInfo.version;

function useFooterPWA() {
  try {
    return usePWA();
  } catch {
    return null;
  }
}

export function DesktopFooter(p: { variant?: 'full' | 'privacy-only' }): JSX.Element {
  const variant = p.variant ?? 'full';
  const copy = useDesktopCopy();
  const network = useActiveNetwork();
  const online = useOnline();
  const pwa = useFooterPWA();
  const words = useNavigationCopy();
  const explorer = explorerUrl('', network);
  const privacyHref = `${serializeRoute({ name: 'portfolio' })}privacy/`;
  return (
    <footer data-desktop-footer={variant} className="w-full text-caption text-pax-secondary">
      <div
        className="mx-auto grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-gutter-desktop py-6"
        style={{ maxWidth: DESKTOP_VAR.gridMax }}
      >
        <div data-footer-start="" className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          <a href={privacyHref} data-footer-link="privacy" className={FOOTER_LINK}>
            {copy.desktop.privacy}
          </a>
          {variant === 'full' && pwa?.isInstallable ? (
            <button
              type="button"
              data-footer-install=""
              onClick={() => void pwa.promptInstall()}
              className={FOOTER_LINK}
            >
              {copy.desktop.install}
            </button>
          ) : null}
          {variant === 'full' && pwa?.updateAvailable ? (
            <span
              data-footer-update=""
              className="inline-flex flex-wrap items-center gap-2"
              role="status"
            >
              {words.updateReady}
              <Button
                variant="text"
                size="compact"
                data-footer-restart=""
                onClick={pwa.applyUpdate}
              >
                {words.restart}
              </Button>
            </span>
          ) : null}
          {variant === 'full' ? (
            <span data-footer-version="" className="tabular-nums">
              {copy.settings.version} {WALLET_VERSION}
            </span>
          ) : null}
        </div>
        {variant === 'full' ? (
          <div
            data-footer-end=""
            className="flex min-w-0 flex-wrap items-center justify-end gap-x-4 gap-y-2"
          >
            {explorer ? (
              <a
                href={explorer}
                target="_blank"
                rel="noopener noreferrer"
                data-footer-link="explorer"
                className={FOOTER_LINK}
              >
                {copy.desktop.explorer}
                <ArrowUpRight aria-hidden="true" className="size-icon-xs" />
              </a>
            ) : null}
            <span
              data-footer-network={online ? 'online' : 'offline'}
              className="inline-flex items-center gap-2"
            >
              <NetworkDot online={online} />
              {online ? network.name : copy.desktop.offline}
            </span>
          </div>
        ) : null}
      </div>
    </footer>
  );
}
