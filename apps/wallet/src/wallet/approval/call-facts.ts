import { createCallFacts } from '@sidioralabs/paxeer-wallet-core/approval';
import { namesPorts } from '@/lib/pns';

const decode = createCallFacts({ names: namesPorts });

export function callFacts(...[facts, token]: Parameters<typeof decode>) {
  const call = decode(facts, token);
  // The prompt already renders ERC-20 transfer rows with its call-data summary.
  return call?.functionName === 'transfer' ? undefined : call;
}
