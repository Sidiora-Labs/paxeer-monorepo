import {
  decodeAbiParameters, decodeFunctionData, deploylessCallViaBytecodeBytecode,
  encodeFunctionResult, multicall3Abi, slice, size, type Address, type Hex,
} from 'viem';

// viem wraps aggregate3 in a constructor(bytes code, bytes data) eth_call.
export function deploylessReads(input: Hex, read: (to: Address, data: Hex) => Hex) {
  if (!input.startsWith(deploylessCallViaBytecodeBytecode)) throw new Error('Unexpected deployless call');
  const [, data] = decodeAbiParameters(
    [{ type: 'bytes' }, { type: 'bytes' }],
    slice(input, size(deploylessCallViaBytecodeBytecode)),
  );
  const call = decodeFunctionData({ abi: multicall3Abi, data });
  if (call.functionName !== 'aggregate3') throw new Error('Expected aggregate3');
  return encodeFunctionResult({
    abi: multicall3Abi, functionName: 'aggregate3',
    result: call.args[0].map(({ target, callData }) => ({ success: true, returnData: read(target, callData) })),
  });
}
