import { serverRead } from '@/core/server-read';
import type { Metadata } from 'next';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { HttpError, Operations, SdkClient } from '@kindle/sdk';
import { backendConfiguration } from '@/core/backend-origins';
import BountyDetailPage from '@/page-modules/bounties/detail';
import { bountiesContract } from '@/widgets/bounties/bounties-contract';
import { COIN_TEXT_CONTROLS } from '@/utils/coin-text-policy.mjs';

interface Props { params: Promise<{ bountyId: string }> }

/** Bounty ids are UUIDs (IF_BOUNTY_GET path parameter, format uuid); anything else names no bounty. */
const BOUNTY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The gateway's host-only session cookies on the page origin. */
const SESSION_COOKIES = ['__Host-kindle_refresh', '__Host-kindle_access'];
/** The title when the bounty is not read or its read cannot name it. */
const FALLBACK_TITLE = 'Bounty';
/** Longest bounty title in the tab, ellipsis included. */
const TITLE_LIMIT = 60;

function decoded(value: string): string | null {
  try { return decodeURIComponent(value); } catch { return null; }
}

/**
 * A bounty's title for the tab: control and direction characters removed, white space collapsed, and
 * cut to TITLE_LIMIT characters on a word boundary with an ellipsis. Null when nothing is left.
 */
function bountyTabTitle(title: string): string | null {
  const text = title.replace(new RegExp(COIN_TEXT_CONTROLS.source, 'gu'), ' ').replace(/\s+/gu, ' ').trim();
  if (!text) return null;
  const characters = Array.from(text);
  if (characters.length <= TITLE_LIMIT) return text;
  const head = characters.slice(0, TITLE_LIMIT - 1).join('');
  const boundary = /\s/u.test(characters[TITLE_LIMIT - 1]) ? head.length : head.lastIndexOf(' ');
  return `${(boundary > 0 ? head.slice(0, boundary) : head).trimEnd()}\u2026`;
}

/**
 * The public read for a visitor without a session: `missing` only when it answers 404 NOT_FOUND,
 * `title` only when it returns this bounty. The public read also hides drafts, which their
 * signed-in creator may open, so a visitor with a session cookie is not read for: they always
 * reach the page and the signed-in read decides there. Any other outcome (not served,
 * unreachable, slow, unreadable) leaves the decision to the page and the title generic.
 */
const publicRead = cache(async (bountyId: string): Promise<{ missing: boolean; title: string | null }> => {
  const unread = { missing: false, title: null };
  const jar = await cookies();
  if (SESSION_COOKIES.some(name => jar.has(name))) return unread;
  const origins = backendConfiguration().origins;
  if (!origins) return unread;
  const fetcher: typeof fetch = (input, init) => serverRead(input, { ...init, cache: 'no-store' });
  const client = new SdkClient({
    apiOrigin: origins.gateway, identityOrigin: origins.gateway, mediaOrigin: origins.gateway,
    streamOrigin: origins.stream, approvedStreamOrigins: [origins.stream], production: process.env.NODE_ENV === 'production',
  }, fetcher);
  let response;
  try {
    response = await new Operations(client).call('IF_BOUNTY_GET', { path: { bountyId } }, { signal: AbortSignal.timeout(2500) });
  } catch (error) {
    return { missing: error instanceof HttpError && error.status === 404 && error.envelope?.code === 'NOT_FOUND', title: null };
  }
  try {
    return { missing: false, title: bountyTabTitle(bountiesContract.validateBountyResponse(response, bountyId).data.bounty.title) };
  } catch {
    return unread;
  }
});

/** The bounty this route names and its public read, or notFound() for an id that names none. */
async function bountyOrNotFound(params: Props['params']): Promise<{ id: string; title: string | null }> {
  const { bountyId } = await params;
  const id = decoded(bountyId);
  if (id === null || !BOUNTY_ID.test(id)) notFound();
  const read = await publicRead(id);
  if (read.missing) notFound();
  return { id, title: read.title };
}

/**
 * Decides the not-found case in the metadata as well, so the document is titled by not-found.tsx
 * ("Bounty not found") instead of the generic title. A bounty the public read returns is titled
 * by its own title; otherwise the title is generic. The public read is shared with the page
 * through cache(), one read per request.
 */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { title } = await bountyOrNotFound(params);
  return { title: title ?? FALLBACK_TITLE };
}

export default async function BountyPage({ params }: Props) {
  const { id } = await bountyOrNotFound(params);
  return <BountyDetailPage bountyId={id} />;
}
