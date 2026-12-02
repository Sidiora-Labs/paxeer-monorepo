import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { getWalletPortfolio, initBlockscout } from '@/lib/data';
import { parseWalletReadRequest, walletReadResponseHeaders } from '@/lib/wallet-read-contract';
import { productionTokenMetadata } from './tokenMetadata';

export async function bridgePortfolio(owner: string, asset: string) {
  const metadata = await productionTokenMetadata();
  const read = (name: string): unknown =>
    JSON.parse(
      readFileSync(
        path.resolve(__dirname, `../../../../../tools/ui-check/surfaces/wallet/${name}.json`),
        'utf8'
      )
    );
  const tokenBalances = read('token-balances') as {
    token: { address_hash: string; decimals: string; symbol: string };
    value: string;
  }[];
  tokenBalances.push({
    ...tokenBalances[1]!,
    token: {
      ...tokenBalances[1]!.token,
      address_hash: asset,
      decimals: String(metadata.decimals),
      symbol: metadata.symbol,
    },
    value: '100000000000000000000',
  });
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    for (const [key, value] of Object.entries(
      walletReadResponseHeaders(parseWalletReadRequest(url))
    ))
      response.setHeader(key, value);
    response.setHeader('content-type', 'application/json');
    if (url.pathname.endsWith('/token-balances')) response.end(JSON.stringify(tokenBalances));
    else if (url.pathname.endsWith('/counters')) response.end(JSON.stringify(read('counters')));
    else if (url.pathname === `/api/v2/addresses/${owner}`)
      response.end(JSON.stringify(read('address')));
    else response.writeHead(404).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  initBlockscout({
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    timeoutMs: 2000,
  });
  try {
    return await getWalletPortfolio(owner, { fresh: true });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
}
