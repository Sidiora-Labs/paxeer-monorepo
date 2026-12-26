import { resolveContentDetailed, tendermintHeaders } from '@sidioralabs/paxeer-names';

const rpcUrl = process.env.NAMES_RPC_URL || 'http://127.0.0.1:8545';
const consensus = process.env.NAMES_CONSENSUS_RPC_URL || 'http://127.0.0.1:26657';
const chainId = process.env.NAMES_CHAIN_ID || 'hyperpax_125-1';
const name = process.argv[2] || 'example.pax';
const network = await fetch(rpcUrl, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', method: 'eth_chainId', params: [], id: 1 }),
});
if (!network.ok || (await network.json()).result !== '0x7d')
  throw new Error('Expected chain 125');
const result = await resolveContentDetailed(name, {
  rpcUrl,
  chainId,
  headers: tendermintHeaders(consensus, { chainId }),
});
if (result.status === 'resolved') {
  const { digest, height, endTime } = result.resolution;
  console.log(name, digest, 'height', String(height), 'end', String(endTime));
} else {
  console.log(name, result.reason, 'height', String(result.height));
}
