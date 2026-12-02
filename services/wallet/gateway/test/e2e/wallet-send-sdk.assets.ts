import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { encodeAbiParameters, keccak256, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const directory = process.argv[2];
assert.ok(directory);
const root = resolve(import.meta.dirname, '../../../../..');
const require = createRequire(join(directory, 'contracts/package.json'));
const solc = require('solc');
const paymaster = '0x4444444444444444444444444444444444444444';
const token = '0x21f7b20a555199fa73A238B1a91FD0f549068fEe';
const accounts = Array.from({ length: 3 }, () => {
  const privateKey = generatePrivateKey();
  return { privateKey, address: privateKeyToAccount(privateKey).address };
});
const sources = [
  'contracts/src/BatchCallAndSponsor.sol',
  'contracts/launchpad/contracts/core/SidioraERC20.sol',
];
const output = JSON.parse(
  solc.compile(
    JSON.stringify({
      language: 'Solidity',
      sources: Object.fromEntries(
        sources.map((path) => [path, { content: readFileSync(join(root, path), 'utf8') }]),
      ),
      settings: {
        optimizer: { enabled: true, runs: 200 },
        evmVersion: 'cancun',
        outputSelection: {
          '*': { '*': ['evm.deployedBytecode', 'storageLayout'], '': ['ast'] },
        },
      },
    }),
    {
      import(path: string) {
        const location = path.startsWith('@')
          ? join(directory, 'contracts/node_modules', path)
          : join(root, path);
        return { contents: readFileSync(location, 'utf8') };
      },
    },
  ),
);
assert.deepEqual(
  (output.errors ?? []).filter((error: { severity: string }) => error.severity === 'error'),
  [],
);
const names = new Map<string, string>();
function visit(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  const node = value as Record<string, unknown>;
  if (node.nodeType === 'VariableDeclaration' && node.mutability === 'immutable')
    names.set(String(node.id), String(node.name));
  for (const child of Object.values(node)) {
    if (Array.isArray(child)) child.forEach(visit);
    else if (child && typeof child === 'object') visit(child);
  }
}
Object.values(output.sources).forEach(visit);
const codes: { address: string; code: string }[] = [];
const storage: { address: string; key: string; value: string }[] = [];
const word = (value: bigint | string) => BigInt(value).toString(16).padStart(64, '0');
const base64 = (hex: string) => Buffer.from(hex.replace(/^0x/, ''), 'hex').toString('base64');
const nameHash = keccak256(toHex('Sidiora'));
const domain = keccak256(
  encodeAbiParameters(
    [
      { type: 'bytes32' },
      { type: 'bytes32' },
      { type: 'bytes32' },
      { type: 'uint256' },
      { type: 'address' },
    ],
    [
      keccak256(
        toHex(
          'EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)',
        ),
      ),
      nameHash,
      keccak256(toHex('1')),
      125n,
      token,
    ],
  ),
);
const immutableValues: Record<string, string | bigint> = {
  rateSource: paymaster,
  maxRateAge: 300n,
  decimals: 6n,
  deploymentFactory: accounts[0]!.address,
  _cachedChainId: 125n,
  _nameHash: nameHash,
  _cachedDomainSeparator: domain,
};
const supply = 10n ** 15n;
for (const [source, contract, address, fields] of [
  [
    sources[0]!,
    'BatchCallAndSponsor',
    paymaster,
    {
      owner: accounts[0]!.address,
      rate: 1_000_000n,
      rateUpdatedAt: BigInt(Math.floor(Date.now() / 1000)),
    },
  ],
  [sources[1]!, 'SidioraERC20', token, { totalSupply: supply }],
] as const) {
  const compiled = output.contracts[source][contract];
  let code: string = compiled.evm.deployedBytecode.object;
  for (const [id, refs] of Object.entries(
    compiled.evm.deployedBytecode.immutableReferences,
  )) {
    const value = immutableValues[names.get(id)!];
    assert.notEqual(value, undefined);
    for (const ref of refs as { start: number; length: number }[]) {
      assert.equal(ref.length, 32);
      code =
        code.slice(0, ref.start * 2) +
        word(value!) +
        code.slice((ref.start + ref.length) * 2);
    }
  }
  codes.push({ address, code: base64(code) });
  for (const [label, value] of Object.entries(fields)) {
    const field = compiled.storageLayout.storage.find(
      (entry: { label: string }) => entry.label === label,
    );
    assert.ok(field);
    storage.push({ address, key: base64(word(field.slot)), value: base64(word(value)) });
  }
  if (contract === 'SidioraERC20') {
    const balances = compiled.storageLayout.storage.find(
      (entry: { label: string }) => entry.label === 'balanceOf',
    );
    assert.ok(balances);
    const key = keccak256(
      encodeAbiParameters(
        [{ type: 'address' }, { type: 'uint256' }],
        [accounts[0]!.address, BigInt(balances.slot)],
      ),
    );
    storage.push({ address, key: base64(key), value: base64(word(supply)) });
  }
}
writeFileSync(join(directory, 'accounts.json'), JSON.stringify(accounts), {
  mode: 0o600,
  flag: 'wx',
});
writeFileSync(
  join(directory, 'evm-genesis.json'),
  JSON.stringify({ codes, states: storage }),
  { mode: 0o600, flag: 'wx' },
);
