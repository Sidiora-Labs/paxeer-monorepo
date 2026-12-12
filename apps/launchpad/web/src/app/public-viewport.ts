import { headers } from 'next/headers';

/** Only a prefetch hint. The mounted browser components decide what to show and
 * issue their normal queries if the hints are absent or the viewport changes. */
export async function compactRequest(breakpoint: number) {
  const request = await headers();
  const width = Number(request.get('sec-ch-viewport-width'));
  if (width > 0) return width < breakpoint;
  return request.get('sec-ch-ua-mobile') === '?1' || /Mobile|iPhone/i.test(request.get('user-agent') ?? '');
}
