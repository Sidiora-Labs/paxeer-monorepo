import { shareProofs } from '../../../../lib/proofs.ts';
import { resolveContentDetailed, tendermintHeaders } from '@sidioralabs/paxeer-names';
import type { NextRequest } from 'next/server.js';
import { nameForHost, serve, type ServeDependencies } from '../../../../lib/serve.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

const readProof = shareProofs();

export function shellDependencies(): ServeDependencies {
  const rpcUrl = required('NAMES_RPC_URL');
  const resolver = process.env.NAMES_RESOLVER || undefined;
  const chainId = process.env.NAMES_CHAIN_ID || 'hyperpax_125-1';
  const consensus = required('NAMES_CONSENSUS_RPC_URL');
  const headers = tendermintHeaders(consensus, { chainId });
  return {
    resolve: (name, signal) =>
      readProof(
        JSON.stringify([name, rpcUrl, consensus, chainId, resolver]),
        (shared) => resolveContentDetailed(name, { rpcUrl, chainId, resolver, headers, signal: shared }),
        signal
      ),
    bucketBaseUrl: required('NAMES_BUCKET_BASE_URL'),
    fetch: globalThis.fetch,
  };
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ label: string; path?: string[] }> }
): Promise<Response> {
  const { label, path = [] } = await context.params;
  const domain = required('NAMES_SHELL_DOMAIN');
  const name = nameForHost(request.headers.get('host') ?? request.nextUrl.host, domain);
  if (name !== `${label}.pax`) return Response.json({ code: 'invalid_site_host' }, { status: 404 });
  const url = new URL(request.url);
  url.pathname = `/${path.map(encodeURIComponent).join('/')}`;
  return serve(
    new Request(url, { method: request.method, headers: request.headers, signal: request.signal }),
    shellDependencies()
  );
}

export const HEAD = GET;
