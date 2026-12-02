import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createVM } from '@ethereumjs/vm';
import { createCustomCommon, Mainnet, Hardfork } from '@ethereumjs/common';
import { Account, createAddressFromString, bytesToHex, hexToBytes } from '@ethereumjs/util';
import { ethers } from 'ethers';

type Vm = Awaited<ReturnType<typeof createVM>>;
let runtime: Promise<Vm> | null = null;
const token = '0x0000000000000000000000000000000000000042';

async function tokenVm() {
  const require = createRequire(import.meta.url);
  const solc: { compile(input: string): string } = require('solc');
  const source = readFileSync(
    path.resolve(__dirname, '../../../../../contracts/launchpad/contracts/WPAX9.sol'),
    'utf8'
  );
  const result = JSON.parse(
    solc.compile(
      JSON.stringify({
        language: 'Solidity',
        sources: { 'WPAX9.sol': { content: source } },
        settings: {
          evmVersion: 'shanghai',
          outputSelection: { '*': { '*': ['evm.deployedBytecode.object'] } },
        },
      })
    )
  ) as {
    contracts?: { 'WPAX9.sol': { WPAX9: { evm: { deployedBytecode: { object: string } } } } };
    errors?: { severity: string; formattedMessage: string }[];
  };
  const failures = result.errors?.filter((error) => error.severity === 'error') ?? [];
  if (failures.length) throw new Error(failures.map((error) => error.formattedMessage).join('\n'));
  const code = result.contracts?.['WPAX9.sol'].WPAX9.evm.deployedBytecode.object;
  if (!code) throw new Error('Wrapped token bytecode is unavailable');
  const vm = await createVM({
    common: createCustomCommon({ chainId: 125 }, Mainnet, { hardfork: Hardfork.Shanghai }),
  });
  await vm.stateManager.putAccount(createAddressFromString(token), new Account());
  await vm.stateManager.putCode(createAddressFromString(token), hexToBytes(`0x${code}`));
  return vm;
}

export async function readProductionToken(data: string): Promise<string> {
  runtime ??= tokenVm();
  const vm = await runtime;
  const result = await vm.evm.runCall({
    to: createAddressFromString(token),
    data: hexToBytes(data as `0x${string}`),
    gasLimit: 1_000_000n,
    isStatic: true,
  });
  if (result.execResult.exceptionError) throw result.execResult.exceptionError;
  return bytesToHex(result.execResult.returnValue);
}

export async function productionTokenMetadata() {
  const abi = new ethers.Interface([
    'function decimals() view returns(uint8)',
    'function symbol() view returns(string)',
  ]);
  const [precision, symbol] = await Promise.all(
    ['decimals', 'symbol'].map(async (name) =>
      abi.decodeFunctionResult(name, await readProductionToken(abi.encodeFunctionData(name)))
    )
  );
  return { decimals: Number(precision![0]), symbol: String(symbol![0]) };
}
