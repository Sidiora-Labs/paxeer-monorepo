import { afterEach, expect, test, vi } from 'vitest';
import { ethers } from 'ethers';
import {
  createNamesClient,
  namesConfig,
  controllerAbi,
  resolverAbi,
  PAXEER_CONTENTHASH_TAG,
  PnsNotConfiguredError,
  type NamesEnvironment,
} from './index.js';

let settings: NamesEnvironment = {};
const setSetting = (key: keyof NamesEnvironment, value: string | undefined) => {
  settings[key] = value;
};
const {
  checkAvailability,
  fetchOwnedDomains,
  fetchDomainDetail,
  fetchAddressName,
  commitName,
  getMinCommitmentAge,
  getRentPrice,
  getWebsite,
  pnsConfigured,
  readPnsContracts,
  renewName,
  setPrimaryName,
  setWebsite,
  transferName,
  websiteUrl,
} = createNamesClient({
  config: () => namesConfig(settings),
  chainId: 125,
  getProvider: () => new ethers.JsonRpcProvider('http://127.0.0.1:1'),
});

const resolverContract = vi.hoisted(() => ({
  setContenthash: vi.fn(),
  contenthash: vi.fn(),
}));

vi.mock('ethers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ethers')>();
  return {
    ...actual,
    ethers: {
      ...actual.ethers,
      Contract: vi.fn(function () {
        return { getFunction: (name: keyof typeof resolverContract) => resolverContract[name] };
      }),
      JsonRpcProvider: vi.fn(),
    },
  };
});

afterEach(() => {
  settings = {};
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

const contractVariables = ['controller', 'publicResolver', 'reverseRegistrar'] as const;

function configureContracts() {
  setSetting('controller', `0x${'11'.repeat(20)}`);
  setSetting('publicResolver', `0x${'22'.repeat(20)}`);
  setSetting('reverseRegistrar', `0x${'33'.repeat(20)}`);
}

async function pns_refuses_writes_until_the_contracts_are_configured() {
  for (const variable of contractVariables) setSetting(variable, 'invalid');
  const signer = new ethers.Wallet(`0x${'01'.repeat(32)}`);
  const getAddress = vi.spyOn(signer, 'getAddress');
  const sendTransaction = vi.spyOn(signer, 'sendTransaction');
  const params = { label: 'alice', owner: signer.address, durationSeconds: 365 * 24 * 60 * 60 };

  expect(pnsConfigured()).toBe(false);
  expect(() => readPnsContracts()).toThrow('name service not configured');
  await expect(commitName(signer, params)).rejects.toBeInstanceOf(PnsNotConfiguredError);
  await expect(renewName(signer, 'alice', params.durationSeconds)).rejects.toBeInstanceOf(
    PnsNotConfiguredError
  );
  await expect(
    transferName(signer, { id: 'alice', name: 'alice.pax' }, signer.address)
  ).rejects.toBeInstanceOf(PnsNotConfiguredError);
  await expect(setPrimaryName(signer, 'alice.pax')).rejects.toBeInstanceOf(PnsNotConfiguredError);
  await expect(setWebsite(signer, 'alice', `0x${'ab'.repeat(32)}`)).rejects.toBeInstanceOf(
    PnsNotConfiguredError
  );
  await expect(checkAvailability('alice')).rejects.toBeInstanceOf(PnsNotConfiguredError);
  await expect(getRentPrice('alice', params.durationSeconds)).rejects.toBeInstanceOf(
    PnsNotConfiguredError
  );
  await expect(getMinCommitmentAge()).rejects.toBeInstanceOf(PnsNotConfiguredError);
  await expect(getWebsite('alice')).rejects.toBeInstanceOf(PnsNotConfiguredError);

  for (const variable of contractVariables) {
    configureContracts();
    setSetting(variable, undefined);
    expect(pnsConfigured()).toBe(false);
    await expect(commitName(signer, params)).rejects.toBeInstanceOf(PnsNotConfiguredError);
    for (const invalid of ['', '0x1234', `0x${'11'.repeat(21)}`, `0x${'gg'.repeat(20)}`]) {
      setSetting(variable, invalid);
      expect(pnsConfigured()).toBe(false);
      await expect(commitName(signer, params)).rejects.toBeInstanceOf(PnsNotConfiguredError);
    }
  }
  expect(ethers.JsonRpcProvider).not.toHaveBeenCalled();
  expect(ethers.Contract).not.toHaveBeenCalled();
  expect(getAddress).not.toHaveBeenCalled();
  expect(sendTransaction).not.toHaveBeenCalled();

  configureContracts();
  expect(pnsConfigured()).toBe(true);
  expect(readPnsContracts()).toEqual({
    controller: `0x${'11'.repeat(20)}`,
    publicResolver: `0x${'22'.repeat(20)}`,
    reverseRegistrar: `0x${'33'.repeat(20)}`,
  });
}

async function pns_website_helpers_encode_the_paxeer_tag() {
  configureContracts();
  const signer = new ethers.Wallet(`0x${'01'.repeat(32)}`);
  const digest = `0x${'ab'.repeat(32)}`;
  const encoded = `0x70617831${digest.slice(2)}`;
  const node = ethers.namehash('alice.pax');
  const wait = vi.fn().mockResolvedValue({ status: 1 });
  resolverContract.setContenthash.mockResolvedValue({ hash: ethers.ZeroHash, wait });

  expect(PAXEER_CONTENTHASH_TAG).toBe(0x70617831);
  await expect(setWebsite(signer, 'alice', digest)).resolves.toBe(ethers.ZeroHash);
  expect(ethers.Contract).toHaveBeenCalledWith(
    readPnsContracts().publicResolver,
    resolverAbi,
    signer
  );
  expect(resolverContract.setContenthash).toHaveBeenCalledExactlyOnceWith(node, encoded);
  expect(wait).toHaveBeenCalledExactlyOnceWith();

  resolverContract.contenthash.mockResolvedValueOnce(encoded);
  await expect(getWebsite('alice')).resolves.toEqual({ digest });
  expect(resolverContract.contenthash).toHaveBeenCalledExactlyOnceWith(node);
  resolverContract.contenthash.mockResolvedValueOnce(`0x70617831${'ab'.repeat(31)}`);
  await expect(getWebsite('alice')).resolves.toBeNull();
  resolverContract.contenthash.mockResolvedValueOnce(`0x70617832${digest.slice(2)}`);
  await expect(getWebsite('alice')).resolves.toBeNull();
  resolverContract.contenthash.mockResolvedValueOnce('0x');
  await expect(getWebsite('alice')).resolves.toBeNull();
  await expect(setWebsite(signer, 'alice', `0x${'ab'.repeat(31)}`)).rejects.toThrow(TypeError);
  await expect(setWebsite(signer, 'alice', digest.slice(2))).rejects.toThrow(TypeError);
  expect(resolverContract.setContenthash).toHaveBeenCalledTimes(1);

  setSetting('shellDomain', undefined);
  expect(websiteUrl('alice')).toBeNull();
  setSetting('shellDomain', 'sites.example');
  expect(websiteUrl('alice')).toBe('https://alice.pax.sites.example/');
}

function pns_controller_abi_keeps_the_registration_tuple_order() {
  const iface = new ethers.Interface(controllerAbi);
  for (const method of ['makeCommitment', 'register']) {
    const registration = iface.getFunction(method)!.inputs[0];
    expect(registration.type).toBe('tuple');
    expect(registration.components!.map((component) => component.name)).toEqual([
      'label',
      'owner',
      'duration',
      'secret',
      'resolver',
      'data',
      'reverseRecord',
      'referrer',
    ]);
    expect(registration.components!.map((component) => component.type)).toEqual([
      'string',
      'address',
      'uint256',
      'bytes32',
      'address',
      'bytes[]',
      'uint8',
      'bytes32',
    ]);
  }
}

test(
  pns_refuses_writes_until_the_contracts_are_configured.name,
  pns_refuses_writes_until_the_contracts_are_configured
);
test(pns_website_helpers_encode_the_paxeer_tag.name, pns_website_helpers_encode_the_paxeer_tag);
test(
  pns_controller_abi_keeps_the_registration_tuple_order.name,
  pns_controller_abi_keeps_the_registration_tuple_order
);

async function pns_reads_report_transport_failure_instead_of_empty_results() {
  const { createServer } = await import('node:http');
  const server = createServer((_request, response) => {
    response.writeHead(503);
    response.end();
  });
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('HTTP listener unavailable');
  setSetting('apiBase', `http://127.0.0.1:${address.port}`);
  try {
    await expect(fetchOwnedDomains(ethers.ZeroAddress)).rejects.toThrow('Names unavailable');
    await expect(fetchAddressName(ethers.ZeroAddress)).rejects.toThrow('Primary name unavailable');
    await expect(fetchDomainDetail('alice.pax')).rejects.toThrow('Name unavailable');
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await expect(fetchOwnedDomains(ethers.ZeroAddress)).rejects.toThrow();
    await expect(fetchDomainDetail('alice.pax')).rejects.toThrow();
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

async function pns_missing_domain_is_distinct_from_unavailable() {
  const { createServer } = await import('node:http');
  const server = createServer((_request, response) => {
    response.writeHead(404);
    response.end();
  });
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('HTTP listener unavailable');
  setSetting('apiBase', `http://127.0.0.1:${address.port}`);
  try {
    await expect(fetchDomainDetail('alice.pax')).resolves.toBeNull();
    await expect(fetchAddressName(ethers.ZeroAddress)).resolves.toBeNull();
    await expect(fetchOwnedDomains(ethers.ZeroAddress)).rejects.toThrow('Names unavailable');
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function pns_website_urls_require_a_valid_configured_domain_and_label() {
  setSetting('shellDomain', undefined);
  expect(websiteUrl('alice')).toBeNull();
  for (const domain of [
    'https://sites.example',
    'sites.example/path',
    'sites.example?x',
    'sites.example:443',
    'name@sites.example',
  ]) {
    setSetting('shellDomain', domain);
    expect(websiteUrl('alice')).toBeNull();
  }
  setSetting('shellDomain', 'sites.example');
  expect(websiteUrl('../alice')).toBeNull();
  expect(websiteUrl('alice')).toBe('https://alice.pax.sites.example/');
}

test(
  pns_reads_report_transport_failure_instead_of_empty_results.name,
  pns_reads_report_transport_failure_instead_of_empty_results
);
test(
  pns_missing_domain_is_distinct_from_unavailable.name,
  pns_missing_domain_is_distinct_from_unavailable
);
test(
  pns_website_urls_require_a_valid_configured_domain_and_label.name,
  pns_website_urls_require_a_valid_configured_domain_and_label
);

async function pns_views_can_require_a_configured_read_service() {
  const { createServer } = await import('node:http');
  const server = createServer((_request, response) => {
    response.writeHead(503, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: { code: 'name_service_not_configured' } }));
  });
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('HTTP listener unavailable');
  setSetting('apiBase', `http://127.0.0.1:${address.port}`);
  try {
    await expect(fetchOwnedDomains(ethers.ZeroAddress)).resolves.toEqual([]);
    await expect(fetchDomainDetail('alice.pax')).resolves.toBeNull();
    await expect(fetchAddressName(ethers.ZeroAddress)).resolves.toBeNull();
    const options = { requireConfigured: true };
    await expect(fetchOwnedDomains(ethers.ZeroAddress, options)).rejects.toBeInstanceOf(
      PnsNotConfiguredError
    );
    await expect(fetchDomainDetail('alice.pax', options)).rejects.toBeInstanceOf(
      PnsNotConfiguredError
    );
    await expect(fetchAddressName(ethers.ZeroAddress, options)).rejects.toBeInstanceOf(
      PnsNotConfiguredError
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test(
  pns_views_can_require_a_configured_read_service.name,
  pns_views_can_require_a_configured_read_service
);

test('bound contract methods preserve the configuration guard and legacy aliases', async () => {
  const getProvider = vi.fn<() => ethers.Provider>();
  const client = createNamesClient({
    config: () => namesConfig({ controller: 'invalid' }),
    chainId: 125,
    getProvider,
  });
  expect(client.lookup).toBe(client.lookupDomain);
  expect(client.register).toBe(client.registerName);
  expect(client.renew).toBe(client.renewName);
  expect(client.transfer).toBe(client.transferName);
  expect(client.setPrimary).toBe(client.setPrimaryName);
  const signer = new ethers.Wallet(`0x${'01'.repeat(32)}`);
  const send = vi.spyOn(signer, 'sendTransaction');
  const registration = {
    label: 'alice',
    owner: signer.address,
    duration: 31536000n,
    secret: ethers.ZeroHash,
    resolver: `0x${'22'.repeat(20)}`,
    data: [],
    reverseRecord: 1,
    referrer: ethers.ZeroHash,
    _array: [],
  };
  await expect(
    client.register(signer, registration, { base: 1n, premium: 0n, total: 1n })
  ).rejects.toBeInstanceOf(PnsNotConfiguredError);
  await expect(client.renew(signer, 'alice', 31536000)).rejects.toBeInstanceOf(
    PnsNotConfiguredError
  );
  await expect(
    client.transfer(signer, { id: 'alice', name: 'alice.pax' }, signer.address)
  ).rejects.toBeInstanceOf(PnsNotConfiguredError);
  await expect(client.setPrimary(signer, 'alice.pax')).rejects.toBeInstanceOf(
    PnsNotConfiguredError
  );
  expect(getProvider).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});
