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
