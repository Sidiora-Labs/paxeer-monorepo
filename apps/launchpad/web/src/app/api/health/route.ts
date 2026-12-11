import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const COMMIT = /^[0-9a-f]{40}$/;

// The image build sets NEXT_PUBLIC_BUILD_COMMIT from its COMMIT argument; a
// build without one, or with a malformed one, reports "unknown".
function buildCommit(): string {
  const commit = process.env.NEXT_PUBLIC_BUILD_COMMIT;
  return commit && COMMIT.test(commit) ? commit : 'unknown';
}

export function GET() {
  return NextResponse.json({ status: 'ok', commit: buildCommit() }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
}
