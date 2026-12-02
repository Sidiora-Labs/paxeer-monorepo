import { NextResponse } from 'next/server';
import { resolveWalletConfig } from '@/wallet/config';
import { PAXEER_CONFIG } from '@/lib/constants';
import { READ_UPSTREAM_BASE, READ_UPSTREAM_HEALTH_PATH } from '@/lib/read-upstream';
import { captureError, logEvent } from '@/lib/observability';
import { readBoundedUpstream } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SEMANTIC_VERSION =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

type CheckStatus = 'ok' | 'degraded' | 'off';

interface HealthCheck {
  status: CheckStatus;
  latencyMs: number;
}

async function timedCheck(fn: (signal: AbortSignal) => Promise<void>): Promise<HealthCheck> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_000);
  try {
    await fn(controller.signal);
    return { status: 'ok', latencyMs: Date.now() - startedAt };
  } catch {
    return {
      status: 'degraded',
      latencyMs: Date.now() - startedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function checkRpc(signal: AbortSignal): Promise<void> {
  const res = await fetch(PAXEER_CONFIG.rpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
    signal,
    cache: 'no-store',
    redirect: 'error',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const response = await readBoundedUpstream(res, {
    maxBytes: 16_384,
    allowedContentTypes: new Set(['application/json']),
  });
  const body: unknown = JSON.parse(Buffer.from(response.body).toString('utf-8'));
  if (
    typeof body !== 'object' ||
    body === null ||
    !('result' in body) ||
    typeof body.result !== 'string' ||
    !/^0x[0-9a-f]+$/i.test(body.result)
  ) {
    throw new Error('Chain response is invalid');
  }
  if (BigInt(body.result) !== 125n) {
    throw new Error('RPC chain is not Paxeer');
  }
}

async function checkHttp(url: string, signal: AbortSignal, headers?: HeadersInit): Promise<void> {
  const res = await fetch(url, {
    method: 'GET',
    headers,
    signal,
    cache: 'no-store',
    redirect: 'error',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

async function checkWalletHealth(url: string, signal: AbortSignal): Promise<string> {
  const res = await fetch(url, {
    method: 'GET',
    signal,
    cache: 'no-store',
    redirect: 'error',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const response = await readBoundedUpstream(res, {
    maxBytes: 16_384,
    allowedContentTypes: new Set(['application/json']),
  });
  const body: unknown = JSON.parse(Buffer.from(response.body).toString('utf-8'));
  if (
    typeof body !== 'object' ||
    body === null ||
    !('ok' in body) ||
    body.ok !== true ||
    !('service' in body) ||
    body.service !== 'paxeer-wallet-api' ||
    !('version' in body) ||
    typeof body.version !== 'string' ||
    body.version.trim() !== body.version ||
    !SEMANTIC_VERSION.test(body.version) ||
    !('chain_id' in body) ||
    body.chain_id !== 125
  ) {
    throw new Error('Wallet health response is invalid');
  }
  return body.version;
}

export function livenessResponse() {
  return NextResponse.json(
    { status: 'ok', check: 'liveness', timestamp: new Date().toISOString() },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function GET(request: Request) {
  const mode = new URL(request.url).searchParams.get('mode') ?? 'readiness';
  if (mode === 'liveness') {
    return livenessResponse();
  }
  if (mode !== 'readiness') {
    return NextResponse.json(
      {
        error: {
          code: 'HEALTH_MODE_INVALID',
          message: 'Health mode is invalid',
        },
      },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }
  const wallet = resolveWalletConfig();
  let apiVersion: string | undefined;
  const pushPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const pushPrivateKey = process.env.VAPID_PRIVATE_KEY;
  const checks = {
    rpc: await timedCheck((signal) => checkRpc(signal)),
    indexer: await timedCheck((signal) =>
      checkHttp(`${READ_UPSTREAM_BASE}${READ_UPSTREAM_HEALTH_PATH}`, signal)
    ),
    supabase: await timedCheck(async (signal) => {
      if (!wallet.ok) throw wallet.error;
      await checkHttp(`${wallet.config.identityUrl}/auth/v1/health`, signal, {
        apikey: wallet.config.identityKey,
      });
    }),
    embeddedWallet: await timedCheck(async (signal) => {
      if (!wallet.ok) throw wallet.error;
      apiVersion = await checkWalletHealth(`${wallet.config.gatewayUrl}/healthz`, signal);
    }),
    push: {
      status:
        !pushPublicKey && !pushPrivateKey
          ? 'off'
          : pushPublicKey && pushPrivateKey
            ? 'ok'
            : 'degraded',
      latencyMs: 0,
    } satisfies HealthCheck,
  };

  const degraded = Object.values(checks).some((check) => check.status === 'degraded');
  const requiredDegraded = [
    checks.rpc,
    checks.indexer,
    checks.supabase,
    checks.embeddedWallet,
  ].some((check) => check.status === 'degraded');
  logEvent(degraded ? 'warn' : 'info', 'health_check', { degraded });
  if (degraded && process.env.HEALTH_CAPTURE_DEGRADED === 'true') {
    captureError(new Error('Health check degraded'), 'health_check_degraded', {
      checks: JSON.stringify(checks),
    });
  }

  return NextResponse.json(
    {
      status: degraded ? 'degraded' : 'ok',
      check: 'readiness',
      timestamp: new Date().toISOString(),
      apiVersion,
      checks,
    },
    {
      status: requiredDegraded ? 503 : 200,
      headers: { 'Cache-Control': 'no-store' },
    }
  );
}
