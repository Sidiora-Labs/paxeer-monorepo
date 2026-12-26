import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { labelhash, NAMES_RESOLVER } from '@sidioralabs/paxeer-names';
import {
  bytesToHex,
  createWalletClient,
  http,
  parseAbi,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { CommandError, network, reasons, writeNonce } from './network.ts';

export const registrationAbi = parseAbi([
  'struct Registration { string label; address owner; uint256 duration; bytes32 secret; address resolver; bytes[] data; uint8 reverseRecord; bytes32 referrer; }',
  'function paused() view returns (bool)',
  'function nameExpires(uint256) view returns (uint256)',
  'function GRACE_PERIOD() view returns (uint256)',
  'function governance() view returns (address)',
  'function reserved(bytes32) view returns (bool)',
  'function available(string) view returns (bool)',
  'function minRegistrationDuration() view returns (uint256)',
  'function maxRegistrationDuration() view returns (uint256)',
  'function minCommitmentAge() view returns (uint256)',
  'function maxCommitmentAge() view returns (uint256)',
  'function rentPrice(string,uint256) view returns (uint256,uint256)',
  'function makeCommitment(Registration registration) pure returns (bytes32)',
  'function commit(bytes32)',
  'function commitments(bytes32) view returns (uint256)',
  'function register(Registration registration) payable',
]);

export async function register({
  name,
  rpcUrl,
  privateKey,
  owner,
  duration,
}: {
  name: string;
  rpcUrl: string;
  privateKey: Hex;
  owner?: Address;
  duration: bigint;
}) {
  const account = privateKeyToAccount(privateKey);
  const recipient = owner ?? account.address;
  if (recipient === zeroAddress || recipient.toLowerCase() === NAMES_RESOLVER)
    throw new CommandError('Invalid registration owner');
  if (!/^[a-z0-9-]{3,63}\.pax$/.test(name))
    throw new CommandError('Register a second-level .pax name');
  const label = name.slice(0, -4);
  const client = network(rpcUrl);
  const contract = { abi: registrationAbi, address: NAMES_RESOLVER };
  if ((await client.getChainId()) !== 125) throw new CommandError('Expected Paxeer chain 125');
  const status = await client.call({ to: contract.address, data: '0x5c975abb' });
  if (!status.data || status.data === '0x') throw new CommandError(reasons.names_not_active);
  if (BigInt(status.data)) throw new CommandError('Names are paused');
  const [reserved, available, governance, min, max, minAge, maxAge] = await Promise.all([
    client.readContract({ ...contract, functionName: 'reserved', args: [labelhash(label)] }),
    client.readContract({ ...contract, functionName: 'available', args: [label] }),
    client.readContract({ ...contract, functionName: 'governance' }),
    client.readContract({ ...contract, functionName: 'minRegistrationDuration' }),
    client.readContract({ ...contract, functionName: 'maxRegistrationDuration' }),
    client.readContract({ ...contract, functionName: 'minCommitmentAge' }),
    client.readContract({ ...contract, functionName: 'maxCommitmentAge' }),
  ]);
  if (reserved) {
    if (governance.toLowerCase() !== account.address.toLowerCase())
      throw new CommandError('Name is reserved for governance');
    const [expiry, grace, block] = await Promise.all([
      client.readContract({
        ...contract,
        functionName: 'nameExpires',
        args: [BigInt(labelhash(label))],
      }),
      client.readContract({ ...contract, functionName: 'GRACE_PERIOD' }),
      client.getBlock(),
    ]);
    if (expiry && block.timestamp <= expiry + grace)
      throw new CommandError('Reserved name is already registered or still in grace');
    console.error(`Governance is registering reserved name ${name} for ${recipient}`);
  } else if (!available) throw new CommandError('Name is unavailable');
  if (duration < min || duration > max)
    throw new CommandError(`Duration must be between ${min} and ${max} seconds`);
  const registration = {
    label,
    owner: recipient,
    duration,
    secret: bytesToHex(randomBytes(32)),
    resolver: NAMES_RESOLVER,
    data: [],
    reverseRecord: 0,
    referrer: zeroHash,
  };
  const [commitment, [base, premium], balance, gasPrice] = await Promise.all([
    client.readContract({ ...contract, functionName: 'makeCommitment', args: [registration] }),
    client.readContract({ ...contract, functionName: 'rentPrice', args: [label, duration] }),
    client.getBalance({ address: account.address }),
    client.getGasPrice(),
  ]);
  // The reveal cannot be estimated before a mature commitment exists.
  const gasBudget = gasPrice * (200_000n + 500_000n);
  const price = base + premium;
  if (balance < price + gasBudget)
    throw new CommandError(
      `Insufficient balance for price ${price} wei plus estimated gas ${gasBudget} wei`
    );
  const wallet = createWalletClient({ account, chain: client.chain, transport: http(rpcUrl) });
  const commit = await wallet.writeContract({
    nonce: await writeNonce(client, account.address),
    ...contract,
    functionName: 'commit',
    args: [commitment],
  });
  const receipt = await client.waitForTransactionReceipt({ hash: commit });
  if (receipt.status !== 'success') throw new CommandError('Commitment reverted');
  const committed = await client.readContract({
    ...contract,
    functionName: 'commitments',
    args: [commitment],
  });
  if (!committed) throw new CommandError('Commitment missing');
  let age = (await client.getBlock()).timestamp - committed;
  while (age < minAge) {
    await delay(Number(minAge - age > 1n ? minAge - age - 1n : 0n) * 1000 + 500);
    age = (await client.getBlock()).timestamp - committed;
  }
  if (age >= maxAge) throw new CommandError('Commitment expired');
  if (await client.readContract({ ...contract, functionName: 'paused' }))
    throw new CommandError('Names are paused');
  const hash = await wallet.writeContract({
    nonce: await writeNonce(client, account.address),
    ...contract,
    functionName: 'register',
    args: [registration],
    value: price,
  });
  if ((await client.waitForTransactionReceipt({ hash })).status !== 'success')
    throw new CommandError('Registration reverted');
  return { name, owner: recipient, commit, hash };
}
