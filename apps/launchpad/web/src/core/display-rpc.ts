import { createPublicClient, http } from 'viem';
import { getPaxeerRpcUrl } from './rpc';

// Coalesce display-only reads made in the same turn. No wallet or signing transport.
function createDisplayClient() {
  return createPublicClient({
    transport: http(getPaxeerRpcUrl(), { batch: { wait: 0, batchSize: 20 }, retryCount: 0 }),
  });
}

let client: ReturnType<typeof createDisplayClient> | undefined;
export function displayRpc() {
  return client ??= createDisplayClient();
}
