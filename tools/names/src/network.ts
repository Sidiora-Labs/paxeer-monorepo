import {
  NAMES_RESOLVER,
  ProofError,
  ProofRateLimitError,
  ChainIdError,
  resolveContentDetailed,
  tendermintHeaders,
  type ResolutionFailureReason,
} from '@sidioralabs/paxeer-names';
import {
  createPublicClient,
  defineChain,
  http,
  type Address,
  type PublicClient,
  type Chain,
  type HttpTransport,
} from 'viem';

export class CommandError extends Error {}

export const reasons: Record<ResolutionFailureReason, string> = {
  names_not_active: 'names are not active on this network',
  never_made: 'name has never been registered or created',
  ended: 'name expired and grace ended',
  parent_changed_hands: 'parent changed hands',
  resolver_elsewhere: 'name uses another resolver',
  no_digest: 'Name has no supported contenthash',
};

export function network(rpcUrl: string): PublicClient<HttpTransport, Chain> {
  const chain = defineChain({
    id: 125,
    name: 'Paxeer',
    nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
  });
  return createPublicClient({
    chain,
    transport: http(rpcUrl, { retryCount: 0 }),
    pollingInterval: 500,
  });
}

export async function inspect({
  name,
  rpcUrl,
  consensusRpcUrl = process.env.NAMES_CONSENSUS_RPC_URL,
  resolver = NAMES_RESOLVER,
}: {
  name: string;
  rpcUrl: string;
  consensusRpcUrl?: string;
  resolver?: Address;
}) {
  if (!consensusRpcUrl)
    throw new CommandError(
      'Supply --consensus-rpc or NAMES_CONSENSUS_RPC_URL for header verification'
    );
  if (resolver.toLowerCase() !== NAMES_RESOLVER)
    throw new CommandError('Only the native resolver at 0x1028 is supported');
  const chainId = process.env.NAMES_CHAIN_ID || 'hyperpax_125-1';
  const client = network(rpcUrl);
  if ((await client.getChainId()) !== 125) throw new CommandError('Expected Paxeer chain 125');
  console.error('Checking the name proof. This may take up to a minute.');
  try {
    return await resolveContentDetailed(name, {
      rpcUrl,
      resolver,
      chainId,
      headers: tendermintHeaders(consensusRpcUrl, { chainId }),
    });
  } catch (error) {
    if (error instanceof ChainIdError) throw new CommandError(error.message);
    if (error instanceof ProofRateLimitError) throw new CommandError(error.message);
    if (error instanceof ProofError && error.retriesExhausted)
      throw new CommandError(
        "Could not verify the node's proof after several tries. Try again or use another node."
      );
    throw new CommandError('Cannot verify name proof or header. Check --rpc and --consensus-rpc');
  }
}

export async function writeNonce(client: ReturnType<typeof network>, address: Address) {
  try {
    return await client.getTransactionCount({ address, blockTag: 'pending' });
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes('pending served by sequencer'))
      throw new CommandError('Cannot read the pending transaction count');
    return client.getTransactionCount({ address, blockTag: 'latest' });
  }
}
