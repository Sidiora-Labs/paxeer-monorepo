import type { Address, Chain, Hex } from 'viem';
import { numberToHex } from 'viem';

import type { Session } from './injected';
import { walletError } from './injected';

interface Transaction {
  to: Address;
  value: Hex;
  data?: Hex;
}

async function ensureChain({ provider }: Session, chain: Chain) {
  const chainId = numberToHex(chain.id);
  const onTarget = async() => Number(await provider.request({ method: 'eth_chainId' })) === chain.id;
  const switchChain = () => provider.request({ method: 'wallet_switchEthereumChain', params: [ { chainId } ] });
  if (await onTarget()) return;

  try {
    await switchChain();
  } catch (error) {
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 4902) throw error;
    await provider.request({
      method: 'wallet_addEthereumChain',
      params: [ {
        chainId,
        chainName: chain.name,
        nativeCurrency: chain.nativeCurrency,
        rpcUrls: [ ...chain.rpcUrls.default.http ],
        blockExplorerUrls: chain.blockExplorers ? [ chain.blockExplorers.default.url ] : undefined,
      } ],
    });
    if (await onTarget()) return;
    await switchChain();
  }
  if (!await onTarget()) throw new Error();
}

export default async function sendInjectedTransaction(session: Session, chain: Chain, transaction: Transaction) {
  const { provider, address, isCurrent } = session;
  if (!isCurrent()) throw new Error('Reconnect your wallet and try again.');
  try {
    await ensureChain(session, chain);
  } catch (error) {
    throw new Error(walletError(error, `Switch to ${ chain.name } in your wallet and try again.`));
  }

  if (!isCurrent()) throw new Error('Reconnect your wallet and try again.');
  const request = { ...transaction, from: address, chainId: numberToHex(chain.id) };
  let gas: Hex;
  try {
    gas = await provider.request({ method: 'eth_estimateGas', params: [ request ] });
  } catch (error) {
    throw new Error(walletError(error, 'Gas estimation failed. The transaction may revert.'));
  }

  // A wallet can change accounts or networks while the estimate is pending.
  try {
    const [ accounts, chainId ] = await Promise.all([
      provider.request({ method: 'eth_accounts' }),
      provider.request({ method: 'eth_chainId' }),
    ]);
    if (!isCurrent() || accounts[0]?.toLowerCase() !== address.toLowerCase() || Number(chainId) !== chain.id) {
      throw new Error();
    }
    return await provider.request({ method: 'eth_sendTransaction', params: [ { ...request, gas } ] });
  } catch (error) {
    throw new Error(walletError(error, 'Transaction failed. Check your account and network in the wallet.'));
  }
}
