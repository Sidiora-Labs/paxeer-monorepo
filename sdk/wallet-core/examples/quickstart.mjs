import { validateTokenAmount } from '@sidioralabs/paxeer-wallet-core/payment';

const response = await fetch('https://api1.mainnet-beta.paxeer.network', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
  signal: AbortSignal.timeout(10000),
});
if (!response.ok || (await response.json()).result !== '0x7d') throw new Error('Expected Paxeer');
console.log('Chain 125, atomic units:', validateTokenAmount('1.25', 18).toString());
