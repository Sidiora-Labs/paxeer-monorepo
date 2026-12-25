export interface TerminalCoinPreview {
  poolAddress: string;
  tokenAddress: string | null;
  name: string;
  symbol: string;
  image: string | null;
  mcapRaw: string | null;
  /** Spot price in exact decimal USDL per whole token. */
  priceRaw?: string | null;
  change24h?: number | null;
  createdAtMs?: number | null;
  liquidityRaw?: string | null;
  volumeRaw?: string | null;
  holders?: number | null;
}

import Link from 'next/link';
import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from 'react';

const previews = new Map<string, TerminalCoinPreview>();
const MAX_PREVIEWS = 128;

export function rememberTerminalPreview(preview: TerminalCoinPreview): void {
  if (typeof window === 'undefined') return;
  const poolAddress = preview.poolAddress.toLowerCase();
  previews.delete(poolAddress);
  previews.set(poolAddress, { ...preview, poolAddress });
  while (previews.size > MAX_PREVIEWS) previews.delete(previews.keys().next().value!);
}

export function terminalPreview(pool: string): TerminalCoinPreview | null {
  if (typeof window === 'undefined') return null;
  return previews.get(pool.toLowerCase()) ?? null;
}

export function navigateTerminalPath(path: string, preview?: TerminalCoinPreview, replace = false): void {
  if (typeof window === 'undefined') return;
  if (preview) rememberTerminalPreview(preview);
  if (`${window.location.pathname}${window.location.search}` === path) return;
  // A null state lets Next's patched history methods notify usePathname without reusing __NA.
  if (replace) window.history.replaceState(null, '', path);
  else window.history.pushState(null, '', path);
}

type TerminalCoinLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
  href: string;
  preview?: TerminalCoinPreview | null;
  children?: ReactNode;
};

/** Keep plain terminal presses in the current shell so the preview can render before the route read. */
export function TerminalCoinLink({ preview, onClick, target, ...props }: TerminalCoinLinkProps) {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || target) return;
    event.preventDefault();
    navigateTerminalPath(props.href, preview ?? undefined);
  };
  return <Link {...props} href={props.href} target={target} prefetch={false} onClick={handleClick} />;
}

