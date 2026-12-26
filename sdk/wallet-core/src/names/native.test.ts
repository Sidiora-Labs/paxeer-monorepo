import { ethers } from 'ethers';
import { expect, test, vi } from 'vitest';
import {
  controllerAbi,
  createNameBuilder,
  createNamesClient,
  decodeNameError,
  DEFAULT_NAMES_RESOLVER,
  erc721Abi,
  formatPaxPrice,
  namesConfig,
  nativeNamesAbi,
  resolverAbi,
} from './index.js';

const account = `0x${'12'.repeat(20)}`;
const operator = `0x${'34'.repeat(20)}`;
const iface = new ethers.Interface([
  ...controllerAbi,
  'function maxCommitmentAge() view returns (uint256)',
  ...nativeNamesAbi,
  ...erc721Abi,
  ...resolverAbi,
]);
const domain = {
  name: 'alice.pax',
  id: 'alice',
  tokens: [
    {
      contract_hash: DEFAULT_NAMES_RESOLVER,
      type: 'NATIVE_DOMAIN_TOKEN',
      id: BigInt(ethers.id('alice')).toString(),
    },
  ],
};

class NativeProvider extends ethers.AbstractProvider {
  active = true;
  paused = false;
  max = 1000n;
  expiry = 150n;
  resolver = ethers.ZeroAddress;
  addr = account;
  reads: string[] = [];

  override async getNetwork() {
    return ethers.Network.from(125);
  }

  override async getTransactionCount(_account: ethers.AddressLike, _tag?: ethers.BlockTag) {
    return 1;
  }

  override async getBlock() {
    return { timestamp: 100 } as ethers.Block;
  }

  override async call(tx: ethers.TransactionRequest) {
    expect(tx.to).toBe(DEFAULT_NAMES_RESOLVER);
    const method = iface.parseTransaction({ data: ethers.hexlify(tx.data!) })!;
    this.reads.push(method.name);
    if (!this.active) return '0x';
    const results: Record<string, unknown[]> = {
      paused: [this.paused],
      resolver: [this.resolver],
      available: [true],
      rentPrice: [0n, 0n],
      nameExpires: [this.expiry],
      GRACE_PERIOD: [30n],
      minRegistrationDuration: [30n],
      maxRegistrationDuration: [this.max],
      minCommitmentAge: [10n],
      maxCommitmentAge: [100n],
      makeCommitment: [ethers.ZeroHash],
      ownerOf: [account],
      node: [ethers.namehash('addr.reverse')],
      name: [domain.name],
      addr: [this.addr],
      contenthash: [`0x70617831${'12'.repeat(32)}`],
    };
    return iface.encodeFunctionResult(method.fragment, results[method.name]!);
  }
}

function fixture() {
  const provider = new NativeProvider();
  const ports = { config: () => namesConfig(), chainId: 125, getProvider: () => provider };
  const signer = new ethers.VoidSigner(account, provider);
  const send = vi.spyOn(signer, 'sendTransaction');
  return { provider, signer, send, ...createNamesClient(ports), ...createNameBuilder(ports) };
}

test('empty calls mean inactive and never available, pause still permits reads', async () => {
  const client = fixture();
  const { provider } = client;
  provider.active = false;
  expect(await client.getNamesState()).toEqual({
    status: 'inactive',
    reason: 'No names on this network yet.',
  });
  expect(await client.checkAvailability('alice')).toBe(false);
  expect(await client.getWebsite('alice')).toBeNull();
  await expect(client.buildRegisterName(provider, account, 'alice', 60)).rejects.toMatchObject({
    state: { status: 'inactive' },
  });
  provider.active = true;
  provider.paused = true;
  expect(await client.getNamesState()).toMatchObject({ status: 'paused' });
  expect(await client.checkAvailability('alice')).toBe(false);
  expect(await client.getWebsite('alice')).toEqual({ digest: `0x${'12'.repeat(32)}` });
  await expect(
    client.buildSetApprovalForAll(provider, account, operator, true)
  ).rejects.toMatchObject({ state: { status: 'paused' } });
});

test('zero price, chain term limits and rolling expiry are checked again before signing', async () => {
  const client = fixture();
  const { provider } = client;
  expect(await client.getRentPrice('alice', 30)).toEqual({ base: 0n, premium: 0n, total: 0n });
  expect(formatPaxPrice(0n)).toBe('0');
  expect(await client.getRegistrationLimits()).toEqual({ min: 30n, max: 1000n });
  await expect(client.buildRegisterName(provider, account, 'alice', 29)).rejects.toThrow('between');
  await expect(client.buildRegisterName(provider, account, 'alice', 1001)).rejects.toThrow(
    'between'
  );
  await expect(client.buildRenewName(provider, account, 'alice', 951)).rejects.toThrow('maximum');
  const renew = await client.buildRenewName(provider, account, 'alice', 950);
  expect(renew.transaction.value).toBe(0n);
  const commit = await client.buildRegisterName(provider, account, 'alice', 1000);
  expect(commit.registration.value).toBe(0n);
  provider.max = 500n;
  await expect(client.signNameBuild(client.signer, commit)).rejects.toThrow('between');
  await expect(client.completeRegisterName(provider, account, commit.registration)).rejects.toThrow(
    'between'
  );
  expect(client.send).not.toHaveBeenCalled();
});

test('approval reviews keep token and record authority separate and transfer warns of loss', async () => {
  const client = fixture();
  const { provider } = client;
  const move = await client.buildSetApprovalForAll(provider, account, operator, true);
  const edit = await client.buildSetRecordsApprovalForAll(provider, account, operator, true);
  expect(move.transaction.data.slice(0, 10)).toBe('0xa22cb465');
  expect(edit.transaction.data.slice(0, 10)).toBe('0x7f20b6dd');
  expect(client.nameReviews(move)[0]?.notice).toContain('may move all your names');
  expect(client.nameReviews(edit)[0]?.notice).toContain(
    'may change where your names lead and pay to'
  );
  const revoke = await client.buildSetRecordsApprovalForAll(provider, account, operator, false);
  expect(iface.decodeFunctionData('setRecordsApprovalForAll', revoke.transaction.data)[1]).toBe(
    false
  );
  expect(Object.isFrozen(revoke)).toBe(true);
  const transfer = await client.buildTransferName(provider, account, domain, operator);
  expect(client.nameReviews(transfer)[0]?.notice).toMatch(
    /clears its records and ends its subnames/
  );
  provider.paused = true;
  for (const build of [move, edit, transfer])
    await expect(client.signNameBuild(client.signer, build)).rejects.toThrow('paused');
  expect(client.send).not.toHaveBeenCalled();
});

test('forward and reverse must match and a foreign resolver returns no record and permits no send', async () => {
  const client = fixture();
  const { provider } = client;
  expect(await client.resolvePrimaryName(account)).toBe(domain.name);
  provider.addr = operator;
  expect(await client.resolvePrimaryName(account)).toBeNull();
  provider.resolver = DEFAULT_NAMES_RESOLVER;
  expect(await client.resolveNameAddress(domain.name)).toBe(operator);
  const build = await client.buildSetWebsite(provider, account, 'alice', ethers.ZeroHash);
  provider.resolver = operator;
  expect(await client.resolveNameAddress(domain.name)).toBeNull();
  expect(await client.resolvePrimaryName(account)).toBeNull();
  expect(await client.getWebsite('alice')).toBeNull();
  await expect(client.signNameBuild(client.signer, build)).rejects.toThrow('another resolver');
  await expect(client.setPrimaryName(client.signer, domain.name)).rejects.toThrow(
    'another resolver'
  );
  expect(client.send).not.toHaveBeenCalled();
});

test('registration refuses a reverse entry for a different recipient before sending', async () => {
  const client = fixture();
  const registration = {
    label: 'alice',
    owner: operator,
    duration: 60n,
    secret: ethers.ZeroHash,
    resolver: DEFAULT_NAMES_RESOLVER,
    data: [],
    reverseRecord: 1,
    referrer: ethers.ZeroHash,
    _array: [
      'alice',
      operator,
      60n,
      ethers.ZeroHash,
      DEFAULT_NAMES_RESOLVER,
      [],
      1,
      ethers.ZeroHash,
    ],
  };
  await expect(
    client.registerName(client.signer, registration, { base: 0n, premium: 0n, total: 0n })
  ).rejects.toThrow('signer');
  expect(client.send).not.toHaveBeenCalled();
});

test('every names revert has a public reason and pause is distinct', () => {
  const errors = [
    'EmergencyCouncilOnly',
    'GovernanceOnly',
    'InvalidAuthority',
    'Reentrancy',
    'ControllerOnly',
    'InvalidRegistration',
    'Unavailable',
    'NonexistentToken',
    'Unauthorised',
    'InvalidRecipient',
    'InvalidConfiguration',
    'PaxContenthashForm',
    'NodeFrozen',
    'InvalidLabel',
    'NameUnavailable',
    'InvalidRecord',
    'CommitmentExists',
    'CommitmentTooNew',
    'CommitmentExpired',
    'CommitmentMissing',
    'InsufficientPayment',
    'PaymentFailed',
    'NamesPaused',
  ];
  for (const code of errors) {
    const data = ethers.id(`${code}()`).slice(0, 10);
    expect(decodeNameError({ info: { error: { data } } })).toEqual({
      code,
      reason: expect.any(String),
      status: code === 'NamesPaused' ? 'paused' : 'reverted',
    });
  }
  expect(decodeNameError('0x')).toBeNull();
});

test('a foreign resolver leaves renewal, transfer and registration available', async () => {
  const client = fixture();
  const { provider } = client;
  provider.resolver = operator;
  expect((await client.buildRenewName(provider, account, 'alice', 50)).operation).toBe('renew');
  expect((await client.buildTransferName(provider, account, domain, operator)).operation).toBe(
    'transfer'
  );
  expect((await client.buildRegisterName(provider, account, 'alice', 50)).operation).toBe('commit');
  expect(provider.reads).not.toContain('resolver');
});

test('renewal needs a registration and includes the last second of grace', async () => {
  const { provider, buildRenewName } = fixture();
  const renew = () => buildRenewName(provider, account, 'alice', 100);
  const message = 'This name is not registered any more. Register it again.';
  provider.expiry = 0n;
  await expect(renew()).rejects.toThrow(message);
  provider.expiry = 70n;
  expect((await renew()).operation).toBe('renew');
  provider.expiry = 69n;
  await expect(renew()).rejects.toThrow(message);
});

test('sequencer-only pending nonce still checks the confirmed nonce before signing', async () => {
  const client = fixture();
  const { provider } = client;
  let confirmed = 1;
  const count = vi.spyOn(provider, 'getTransactionCount').mockImplementation(async (_, tag) => {
    if (tag === 'pending') throw new Error('pending served by sequencer');
    expect(tag).toBe('latest');
    return confirmed;
  });
  const approval = await client.buildSetRecordsApprovalForAll(provider, account, operator, true);
  expect(approval.transaction.nonce).toBe(1);
  confirmed++;
  await expect(client.signNameBuild(client.signer, approval)).rejects.toMatchObject({
    cause: 'nonce',
  });
  expect(client.send).not.toHaveBeenCalled();
  count.mockRejectedValueOnce(new Error('network unavailable'));
  await expect(client.buildSetApprovalForAll(provider, account, operator, true)).rejects.toThrow(
    'network unavailable'
  );
  expect(count).toHaveBeenCalledTimes(5);
});
