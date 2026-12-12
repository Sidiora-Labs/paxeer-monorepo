import { BaseError, RawContractError, createClient, type CallParameters, type Chain, type Transport } from 'viem';
import { call } from 'viem/actions';
import { chainTiming } from './chain-timing';

export function chainReadClient<C extends Chain, T extends Transport>(chain: C, transport: T) {
  return createClient({
    ...chainTiming,
    chain,
    transport,
    // viem counts input calldata bytes. A dozen ERC20 reads fit comfortably.
    batch: { multicall: { deployless: true, wait: 0, batchSize: 16_384 } },
  }).extend(client => ({
    async call(args: CallParameters<C>) {
      const direct = () => call(client, Object.assign({}, args, { batch: false }));
      if (args.stateOverride || args.blockOverrides || args.account || args.blockHash ||
          args.gas !== undefined || args.value !== undefined || args.authorizationList ||
          !args.to || !args.data || args.batch === false)
        return direct();

      try {
        return await call(client, args);
      } catch (error) {
        // A failed subcall already has its own revert bytes. Only replay a
        // failed envelope. Each waiting caller retries its own read in parallel.
        if (error instanceof BaseError && error.walk(cause => cause instanceof RawContractError))
          throw error;
        return direct();
      }
    },
  }));
}
