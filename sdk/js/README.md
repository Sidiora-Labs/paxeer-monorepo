# @sidioralabs/pax-cosmos

Use these native Paxeer codecs, TypeScript interfaces and REST queries to read module data or prepare protobuf messages for Paxeer v7.2.0, EVM chain 125. Node 22 supports both ESM and CommonJS subpaths.

    npm install @sidioralabs/pax-cosmos

Save as `quickstart.mjs` and run `node quickstart.mjs`. This checks the public JSON-RPC endpoint from `docs/readme/PUBLIC-RPC.md` and round-trips a coin locally.

```js
import { Encoder } from '@sidioralabs/pax-cosmos/encoding'
const response = await fetch('https://api-mainnet-beta.paxeer.network', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', method: 'eth_chainId', params: [], id: 1 }),
  signal: AbortSignal.timeout(15000)
})
const { result } = await response.json()
if (!response.ok || result !== '0x7d') throw new Error('Expected Paxeer chain 125')
const coin = Encoder.cosmos.base.v1beta1.Coin
const bytes = coin.encode(coin.create({ denom: 'upax', amount: '1' })).finish()
console.log(Number(result), coin.decode(bytes))
```

## @sidioralabs/pax-cosmos/encoding

| Subpath and call | Use |
| --- | --- |
| `encoding` → `Encoder.cosmos.bank.v1beta1.MsgSend.create` | Fill omitted fields with protobuf defaults. `fromPartial` also accepts nested partial objects. |
| `encoding` → `encode(message).finish()`, `decode(bytes)` | Convert a message to bytes and back. `$type` holds its fully qualified name. |
| `encoding` → `fromJSON`, `toJSON` | Convert codec JSON, with base64 byte fields and omitted defaults. |
| `encoding` → `paxProtoRegistry`, `aminoConverters` | Look up slash-prefixed codecs and object converters. Check wallet support before signing. |
| `types/cosmos/bank/v1beta1` → `MsgSend` | Import a module interface. Other paths include `types/evm`, `types/tokenfactory` and `types/tendermint/abci`. |
| `rest` → `Querier.cosmos.bank.v1beta1.AllBalances` | Request raw JSON with `{ address }` and `{ pathPrefix, signal }`. |

```typescript
import { Encoder } from '@sidioralabs/pax-cosmos/encoding'
import type { MsgSend } from '@sidioralabs/pax-cosmos/types/cosmos/bank/v1beta1'

function prepare(from_address: string, to_address: string): MsgSend {
  return Encoder.cosmos.bank.v1beta1.MsgSend.create({
    from_address, to_address, amount: [{ denom: 'upax', amount: '1' }]
  })
}
```

Codecs use protobuf field names with the historical TokenFactory spelling `issuerDid`. Some module interfaces retain camelCase fields such as `allowedFeeDenoms`. Use the codec's own input type for encoding. ABCI event attributes are UTF-8 strings. Invalid wire data and integers outside JavaScript's safe range can throw during decoding.

## @sidioralabs/pax-cosmos/rest

Supply a Cosmos REST origin for `pathPrefix`. The HTTPS JSON-RPC origin above only demonstrates EVM network discovery. REST queries cover bank, epoch, EVM, mint, oracle and TokenFactory. Pass pagination as a nested object with a base64 key. HTTP failures, aborts and JSON parse errors reject the promise. See `contracts/rpc.md` for transports. The numeric EVM ID cannot substitute for a Cosmos signing chain ID.

## Provenance

This first-party fork began with Paxeer-Network/pax-js at upstream tag `v1.0.6-pax.1`. The sources for the `dist` files are edited and maintained in this repository. From the full checkout run `npm ci` and `npm test` in `sdk/js` with protoc 3.21 or later. The build generates both module formats from the chain schemas.

Apache-2.0. See LICENSE and NOTICE.
