import { NextResponse } from 'next/server';
import { pushStore } from '@/server/push-store';
import { boundaryErrorResponse } from '@/server/http';
import { currentCampaignAnnouncement } from '@/server/campaign-announcement';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const announcement = await currentCampaignAnnouncement(pushStore);
    const headers = { 'Cache-Control': 'no-store' };
    return announcement
      ? NextResponse.json(announcement, { headers })
      : new NextResponse(null, { status: 204, headers });
  } catch (error) {
    return boundaryErrorResponse(error);
  }
}
