# incipio on Paxeer

Use this ESM client to read incipio pools, spot prices, trades and candles on Paxeer v7.2.0 (chain ID 125). It also prepares unsigned buy and sell calls for a wallet. No account or RPC provider is needed for the market reads.

## Install

Use Node.js 22 or later.

```sh
npm install sidiora-launchpad-v3
```

## Quickstart

Save as `quickstart.mjs` and run `node quickstart.mjs`. The same file ships in `examples/`.

```js
import { connectIncipio } from 'sidiora-launchpad-v3';

const api = await connectIncipio();
const { items } = await api.coins(1);
console.log('chain', api.chainId, 'pools', items.length);
if (items.length) {
  const { poolAddress } = items[0];
  const coin = await api.coin(poolAddress);
  console.log('spotPriceUsdlRaw', coin.spotPriceUsdlRaw, coin.quality);
  console.log('trades', (await api.trades(poolAddress, 1)).items.length);
  const end = new Date();
  const bars = await api.candles(poolAddress, '1d', new Date(end.getTime() - 7 * 86400000), end, 1);
  console.log('candles', bars.items.length);
}
```

The client reads [the public interface](https://launchpad.paxeer.app/agents/interface.json) once per connection and checks the chain before using its HTTPS data origin. The repository names the site in `apps/launchpad/web/src/app/layout.tsx`, the discovery path and market routes in `sdk/launchpad/packages/agent-kit/README.md`, and the data endpoint field in `apps/launchpad/web/src/core/agent-interface.ts`. Reuse the client. Each subsequent read makes one GET.

## Calls

| Call | Result |
| --- | --- |
| `await connectIncipio()` | Market client with `chainId` 125 |
| `api.coins(limit)` | Newest pools with pool and token addresses |
| `api.coin(poolAddress)` | Addresses and `spotPriceUsdlRaw`, or null for an unavailable price |
| `api.trades(poolAddress, limit)` | Recent buys and sells with raw token and USDL amounts |
| `api.candles(poolAddress, interval, from, to, limit)` | Start time, open, high, low and close as numerator/denominator pairs, plus raw USDL volume |
| `buildTrade(input)` | Unsigned `{ chainId, to, data, value }` with zero native value |
| `deploymentFromDocument(document)`, `deploymentFromManifest(manifest)` | Read role addresses from a deployment document or proxy manifest |
| `validateDeployment(deployment)` | Frozen copy after chain and address checks |
| `createLaunchpadClient(publicClient, deployment)` | viem factory, router, quoter and protocol config handles on chain 125 |

Lists resolve to `{ items, quality }` for the first page. Empty arrays are valid. Limits default to 5 and accept integers 1 through 100. Keep limits small to stay within public response size limits. Candle dates are JavaScript Dates in ascending order. Choose `1m`, `5m`, `15m`, `1h`, `4h`, `1d` or `1w`. Market results report `complete`, `partial`, `stale` or `quarantined`. Check quality before using a price. Keep raw amounts as decimal strings or convert to bigint. USDL uses six decimals.

## Preparing a trade

Verify the wallet network and router against a trusted deployment such as the repository's `sdk/launchpad/shared/config/deployment/current.json`. Address validation alone cannot establish contract identity. Use a fresh `quoter.read.quoteExactInput([pool, amountIn, side === 'buy'])` and set a positive minimum output based on the quoted amount and your slippage limit. Check allowance and simulate before asking a wallet to sign.

```js
import { buildTrade } from 'sidiora-launchpad-v3';

function prepare(deployment, pool, side, amountIn, minOut) {
  return buildTrade({
    chainId: deployment.chainId, router: deployment.router, pool, side,
    amountIn, minOut, deadline: BigInt(Math.floor(Date.now() / 1000)) + 120n,
  });
}
```

For `buy`, input is USDL and output is the token. For `sell`, reverse those units. Amounts are positive raw bigint values and the deadline is Unix seconds. Preparation performs no signing, approval or submission. For direct encoding, `sidiora-launchpad-v3/abis` exports `factoryAbi`, `routerAbi`, `quoterAbi`, `protocolConfigAbi` and `erc20Abi`.

## Errors and licence

Reads reject with `MarketHttpError` (numeric `status`) for HTTP errors. Redirects are refused. Fetch, JSON and timeout errors propagate, with a ten-second timeout per GET and no automatic retry. Invalid data or arguments raise errors. Deployment checks and trade preparation throw synchronously.

Apache-2.0. See LICENSE and NOTICE. The ABI source records and their separate Solidity licence identifiers are in provenance.json.
