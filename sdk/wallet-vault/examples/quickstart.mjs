import { deriveAccount } from '@sidioralabs/paxeer-wallet-vault';

const response = await fetch('https://api1.mainnet-beta.paxeer.network', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
  signal: AbortSignal.timeout(10000),
});
if (!response.ok || (await response.json()).result !== '0x7d') throw new Error('Expected Paxeer');
const entropy = crypto.getRandomValues(new Uint8Array(16));
try {
  const address = await deriveAccount(entropy);
  if (!/^0x[0-9a-f]{40}$/i.test(address)) throw new Error('Invalid address');
  console.log('Chain 125, local account derived');
} finally {
  entropy.fill(0);
}
