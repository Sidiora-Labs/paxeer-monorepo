export const METHODS = ['eth_sendTransaction', 'personal_sign', 'eth_signTypedData_v4', 'wallet_switchEthereumChain', 'eth_accounts', 'eth_chainId'] as const;
export function allowedMethod(method: string, params: unknown, chain: number) {
  if (chain !== 125 || !METHODS.some(value => value === method)) return false;
  if (method === 'wallet_switchEthereumChain') {
    if (!Array.isArray(params) || params.length !== 1 || typeof params[0] !== 'object' || params[0] === null) return false;
    return params[0].chainId === '0x7d' || params[0].chainId === 125;
  }
  return true;
}
