import { getAddress, isHex, type EIP1193Provider } from 'viem';
import { parseSiweMessage } from 'viem/siwe';
import { loginChallenge } from '@/widgets/profile/account-transport';

// ERC-7846's experimental signInWithEthereum capability. The gateway binds
// the nonce to an address, so an undisclosed first account needs two steps.
export async function connectLogin(provider: EIP1193Provider, signal: AbortSignal) {
  const accounts = await provider.request({ method: 'eth_accounts' }).catch(() => []);
  if (accounts.length !== 1) return;
  const account = getAddress(accounts[0]);
  const caps = await provider.request({
    method: 'wallet_getCapabilities', params: [account, ['0x7d']],
  }).catch(() => undefined);
  const support = caps?.['0x7d']?.signInWithEthereum as { supported?: boolean } | undefined;
  if (!support?.supported) return;
  const [challenge, { LOGIN_STATEMENTS, validateLoginChallenge }] = await Promise.all([
    loginChallenge(account, signal), import('@/core/wallet-sdk/auth'),
  ]);
  const { message } = validateLoginChallenge(challenge, window.location.origin, account, LOGIN_STATEMENTS);
  const { statement, requestId } = parseSiweMessage(message);
  signal.throwIfAborted();
  const result = await provider.request({
    method: 'wallet_connect',
    params: [{ version: '1', capabilities: { signInWithEthereum: {
      address: account, chainId: '0x7d', version: '1', statement, requestId,
      domain: challenge.domain, uri: challenge.uri, nonce: challenge.nonce,
      issuedAt: challenge.issuedAt, expirationTime: challenge.expiresAt,
    } } }],
  }).catch(error => {
    if (error?.code === 4200 || error?.code === -32601) return;
    throw error;
  });
  if (!result) return;
  const connected = result.accounts[0];
  if (!connected || getAddress(connected.address) !== account) throw new Error('Wallet changed.');
  const proof = connected.capabilities?.signInWithEthereum as { message?: unknown; signature?: unknown } | undefined;
  if (!proof) return { account };
  if (message !== proof.message || !isHex(proof.signature)) throw new Error('Login message changed.');
  validateLoginChallenge(challenge, window.location.origin, account, LOGIN_STATEMENTS);
  return { account, signature: proof.signature, challenge };
}
