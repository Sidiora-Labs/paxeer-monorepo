import { NextRequest, NextResponse } from 'next/server';
import { boundaryErrorResponse, readBoundedJson, requirePushAdmin } from '@/server/http';
import { priceAlertService } from '@/server/price-alerts';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  try {
    const settings = await priceAlertService.manage(await readBoundedJson(request, 16_384));
    return NextResponse.json({ ok: true, settings }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return boundaryErrorResponse(error);
  }
}

export async function GET(request: NextRequest) {
  try {
    requirePushAdmin(request);
    const result = await priceAlertService.evaluate();
    return NextResponse.json({ ok: true, result }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return boundaryErrorResponse(error);
  }
}
