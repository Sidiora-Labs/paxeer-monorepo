import {
  decodeErrorResult, encodeFunctionData, getAddress, parseAbi,
  type Address, type Hex, type PublicClient,
} from 'viem';
import type { RewardClaimResponse } from '../../../../../../sdk/launchpad/packages/production-contracts/src/types.gen';
import type { RuntimeAuthority } from '@/core/runtime-authority';
import { AccountApiError, assertAccount, type AccountSession } from '../profile/account-transport';
import { validatedRewardClaim } from './reward-claim-state';

const abi = parseAbi([
  'function claimFees(uint256 nftId) returns (uint256)',
  'error NotNftOwner()',
  'error WrongStrategy()',
  'error NoFeesAccumulated()',
  'error Error(string)',
  'error Panic(uint256)',
]);

export class ClaimCheckError extends Error {}

function revertReason(error: unknown) {
  let reason: string | undefined;
  for (let cause = error; cause && typeof cause === 'object'; cause = 'cause' in cause ? cause.cause : undefined) {
    if ('data' in cause && typeof cause.data === 'string' && cause.data.startsWith('0x')) {
      try {
        const decoded = decodeErrorResult({ abi, data: cause.data as Hex });
        if (decoded.errorName === 'Error') return String(decoded.args[0]).slice(0, 160);
        if (decoded.errorName === 'NotNftOwner') return 'This wallet no longer owns the reward.';
        if (decoded.errorName === 'WrongStrategy') return 'These fees are no longer set to be claimed.';
        if (decoded.errorName === 'NoFeesAccumulated') return 'There are no fees left to claim.';
        return decoded.errorName;
      } catch { /* Some contracts return only a selector. */ }
    }
    if ('message' in cause && typeof cause.message === 'string') {
      const match = /execution reverted(?::\s*([^\n]{1,160}))?/i.exec(cause.message);
      if (match) reason = match[1] || 'The contract did not return a reason.';
    }
  }
  return reason;
}

export async function claimRead<T>(signal: AbortSignal, read: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      return await read();
    } catch (error) {
      signal.throwIfAborted();
      const reason = revertReason(error);
      if (reason) throw new ClaimCheckError(`Claim simulation reverted. ${reason}`);
      if (error instanceof ClaimCheckError) throw error;
      if (attempt) throw new ClaimCheckError('The network node did not answer. Try again.');
    }
  }
}

export async function checkClaim(
  rewardId: string, scope: AccountSession, authority: RuntimeAuthority,
  client: Pick<PublicClient, 'request'>, prepare: () => Promise<RewardClaimResponse>,
) {
  const { signal } = scope;
  const router = authority.network.network.addresses.FeesRouter;
  if (!router || authority.expiresAt <= Date.now()) throw new ClaimCheckError('The fee contract could not be verified. Refresh the page.');
  const from = getAddress(scope.session.wallet);
  if (!/^creator:[1-9]\d{0,77}$/.test(rewardId)) throw new ClaimCheckError('Invalid creator reward.');
  const nftId = BigInt(rewardId.slice(8));
  const to = getAddress(router);
  const data = encodeFunctionData({ abi, functionName: 'claimFees', args: [nftId] });
  const tx = { from, to, data, value: '0x0' } as const;
  const options = { signal, retryCount: 0, dedupe: false } as const;

  async function preparedRequest() {
    try {
      const prepared = await prepare();
      const request = prepared.data.transactionRequest;
      const decoded = validatedRewardClaim(request, from, to);
      if (decoded.nftId !== nftId || request.data.toLowerCase() !== data) throw new ClaimCheckError('Prepared claim does not match this reward.');
      return prepared;
    } catch (error) {
      // The service has a 2s per-RPC and 5s overall budget. Only a retryable
      // dependency outage may use the attested, simulated call as the retry.
      if (!(error instanceof AccountApiError && error.status === 503 &&
          error.code === 'DEPENDENCY_UNAVAILABLE' && error.retryable === true)) throw error;
      assertAccount(scope);
      return estimateClaim(client, tx, signal);
    }
  }

  async function simulate() {
    const result = await claimRead(signal, () => client.request({
      method: 'eth_call', params: [tx, 'latest'],
    }, options));
    if (!/^0x[0-9a-f]{64}$/i.test(result)) throw new ClaimCheckError('The node returned an invalid claim simulation.');
    if (BigInt(result) === 0n) throw new ClaimCheckError('There are no fees left to claim.');
  }

  async function authorize() {
    const preflight = await claimRead(signal, async () => {
      const head = await authority.network.committedHead(signal);
      return authority.preflight('nft_fees', {
        blockHash: head.hash, trader: from, recipient: from, nftId: nftId.toString(),
      }, signal);
    });
    if (preflight.executionPermitted !== true) throw new ClaimCheckError('The network did not approve this reward for this wallet.');
  }

  const [prepared] = await Promise.all([preparedRequest(), simulate(), authorize()]);
  assertAccount(scope);
  return prepared;
}

async function estimateClaim(
  client: Pick<PublicClient, 'request'>, tx: { from: Address; to: Address; data: Hex; value: '0x0' }, signal: AbortSignal,
): Promise<RewardClaimResponse> {
  const options = { signal, retryCount: 0, dedupe: false } as const;
  const [units, price] = await Promise.all([
    claimRead(signal, () => client.request({ method: 'eth_estimateGas', params: [tx] }, options)),
    claimRead(signal, () => client.request({ method: 'eth_gasPrice' }, options)),
  ]);
  const gas = BigInt(units);
  const cost = gas * BigInt(price);
  if (cost <= 0n || cost >= 1n << 256n) throw new ClaimCheckError('The node returned an invalid network fee.');
  return {
    data: {
      estimatedGasPaxRaw: String(cost),
      transactionRequest: {
        chainId: '125', from: tx.from, to: tx.to, data: tx.data, valueRaw: '0',
        gasLimitRaw: String(gas), maxFeePerGasRaw: null, maxPriorityFeePerGasRaw: null,
      },
    },
    generatedAt: new Date().toISOString(), requestId: crypto.randomUUID(), quality: 'complete',
    nextCursor: null, revision: null, watermark: null,
  };
}
