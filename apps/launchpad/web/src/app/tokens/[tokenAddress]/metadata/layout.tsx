import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/**
 * The coin details page is a client component, so its title comes from this layout. The title
 * does not name the coin: that would need a read of its own on every page view.
 */
export const metadata: Metadata = { title: 'Coin details' };

export default function CoinDetailsLayout({ children }: { children: ReactNode }) {
  return children;
}
