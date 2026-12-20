import { JsonRpcClient } from '@sidioralabs/paxeer-wallet';

const rpc = new JsonRpcClient({
  url: 'https://api1.mainnet-beta.paxeer.network', timeoutMs: 10000,
});
const chain = await rpc.call('eth_chainId');
if (chain !== '0x7d') throw new Error('Expected Paxeer');
console.log('Chain', Number(chain));
