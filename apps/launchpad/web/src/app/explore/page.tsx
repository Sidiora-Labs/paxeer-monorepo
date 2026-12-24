import Explore from '@/page-modules/explore';
import { TrendingBoundary } from '../trending-boundary';
import type { Metadata } from 'next';

interface Props { searchParams: Promise<{ preset?: string | string[] }> }

/**
 * The heading of each tab the address can name ("<tab> coins", as the table's caption reads), by preset id.
 * The preset list lives in a client module, which server metadata cannot read: keep these in step with it.
 */
const tabHeadings: Readonly<Record<string, string>> = Object.freeze({
  trending: 'Trending coins',
  new: 'New coins',
  movers: 'Movers coins',
  volume: 'Volume coins',
  breakout: 'Breakout coins',
  unusual: 'Unusual coins',
  mcap: 'Market cap coins',
});

/** Titled by the chosen tab when the address names one ("/new" lands on "New coins"), "Explore coins" otherwise. */
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { preset } = await searchParams;
  const named = Array.isArray(preset) ? preset[0] : preset;
  return { title: named && Object.hasOwn(tabHeadings, named) ? tabHeadings[named] : 'Explore coins' };
}

export default async function ExplorePage({ searchParams }: Props) {
  const { preset } = await searchParams;
  if (preset && preset !== 'trending') return <Explore />;
  // Resolve the first ranking page before the boundary renders. Keeping the
  // server and first client render on the same rows preserves the streamed DOM
  // while the enrichment queries fill in details after hydration.
  return <TrendingBoundary renderRows><Explore /></TrendingBoundary>;
}
