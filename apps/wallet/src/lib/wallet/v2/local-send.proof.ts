import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  FetchRequest,
  getAddress,
  getBytes,
  Interface,
  JsonRpcProvider,
  keccak256,
  toQuantity,
  Transaction,
  type InterfaceAbi,
} from 'ethers';
import { expect, test } from 'vitest';
import type { RequestArguments } from '@sidioralabs/paxeer-wallet';
import { deriveAccount, withDerivedKey } from '@sidioralabs/paxeer-wallet-vault';
import { createLocalProvider, LocalProviderError, type RpcRead } from '@sidioralabs/paxeer-wallet-vault';

interface DeviceAccount {
  readonly address: string;
  readonly entropy: string;
}

interface NodeError {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

interface Receipt {
  readonly transactionHash: string;
  readonly blockHash: string;
  readonly blockNumber: string;
  readonly status: string;
  readonly from: string;
  readonly to: string | null;
  readonly contractAddress: string | null;
  readonly logs: {
    readonly address: string;
    readonly topics: string[];
    readonly data: string;
  }[];
}

function required(name: string): string {
  const value = process.env[name];
  assert.ok(value, `${name} is required`);
  return value;
}

function wrappedPax(): { token: Interface; bytecode: string } {
  const solc = createRequire(import.meta.url)('solc') as { compile(input: string): string };
  const source = readFileSync(
    resolve(__dirname, '../../../../../../contracts/launchpad/contracts/WPAX9.sol'),
    'utf8'
  );
  const compiled = JSON.parse(
    solc.compile(
      JSON.stringify({
        language: 'Solidity',
        sources: { 'WPAX9.sol': { content: source } },
        settings: {
          optimizer: { enabled: true, runs: 200 },
          evmVersion: 'paris',
          outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } },
        },
      })
    )
  ) as {
    errors?: { severity: string; formattedMessage: string }[];
    contracts: {
      'WPAX9.sol': { WPAX9: { abi: InterfaceAbi; evm: { bytecode: { object: string } } } };
    };
  };
  expect(compiled.errors?.filter((error) => error.severity === 'error') ?? []).toEqual([]);
  const contract = compiled.contracts['WPAX9.sol'].WPAX9;
  expect(contract.evm.bytecode.object.length).toBeGreaterThan(0);
  return { token: new Interface(contract.abi), bytecode: `0x${contract.evm.bytecode.object}` };
}

async function local_native_and_token_send_execute_on_the_test_chain() {
  const directory = required('LOCAL_SEND_RUN');
  const endpoint = new URL(required('LOCAL_SEND_RPC'));
  assert.equal(endpoint.protocol, 'http:');
  assert.equal(endpoint.hostname, '127.0.0.1');
  assert.equal(endpoint.pathname, '/');
  assert.equal(endpoint.username, '');
  assert.equal(endpoint.password, '');
  const accounts = JSON.parse(readFileSync(join(directory, 'accounts.json'), 'utf8')) as {
    sender: DeviceAccount;
    recipient: DeviceAccount;
  };
  const { sender, recipient } = accounts;
  const connection = new FetchRequest(endpoint.href);
  connection.timeout = 8_000;
  const node = new JsonRpcProvider(connection, 125, {
    staticNetwork: true,
    batchMaxCount: 1,
    cacheTimeout: -1,
  });
  const keys: Uint8Array[] = [];
  const signed: Transaction[] = [];
  const approvals: RequestArguments[] = [];
  const nodeErrors: { method: string; error: NodeError }[] = [];
  const receipts: Receipt[] = [];
  let quotes = 0;
  try {
    expect(await node.send('eth_chainId', [])).toBe('0x7d');
    for (const account of [sender, recipient]) {
      const entropy = getBytes(account.entropy);
      try {
        expect(await deriveAccount(entropy)).toBe(account.address);
      } finally {
        entropy.fill(0);
      }
    }
    const read: RpcRead = async (args) => {
      assert.ok(Array.isArray(args.params));
      if (args.method === 'eth_sendRawTransaction') {
        const raw = args.params[0];
        assert.equal(typeof raw, 'string');
        const transaction = Transaction.from(raw);
        expect(transaction.hash).toBe(keccak256(raw));
        signed.push(transaction);
      }
      try {
        return await node.send(args.method, [...args.params]);
      } catch (error) {
        const envelope = error as { info?: { error?: NodeError } };
        assert.ok(envelope.info?.error);
        nodeErrors.push({ method: args.method, error: envelope.info.error });
        throw error;
      }
    };
    const gasPrice = BigInt(await node.send('eth_gasPrice', []));
    expect(gasPrice).toBeGreaterThan(0n);
    const fee = () => {
      quotes += 1;
      return { maxFeePerGas: gasPrice * 2n, maxPriorityFeePerGas: 0n };
    };
    function device(account: DeviceAccount) {
      return createLocalProvider({
        address: account.address,
        chainId: 125,
        read,
        fee,
        confirm: (request) => {
          expect(request.method).toBe('eth_sendTransaction');
          expect(Object.isFrozen(request.params)).toBe(true);
          expect(Object.isFrozen(request.params[0])).toBe(true);
          approvals.push(request);
          return true;
        },
        withKey: async (operation) => {
          expect(approvals.length).toBeGreaterThan(keys.length);
          const entropy = getBytes(account.entropy);
          try {
            return await withDerivedKey(entropy, (key) => {
              keys.push(key);
              return operation(key);
            });
          } finally {
            entropy.fill(0);
          }
        },
      });
    }
    const provider = device(sender);
    async function chain<T>(method: string, params: readonly unknown[]): Promise<T> {
      return (await provider.request({ method, params })) as T;
    }
    async function mined(hash: unknown): Promise<Receipt> {
      assert.equal(typeof hash, 'string');
      const deadline = Date.now() + 60_000;
      while (Date.now() < deadline) {
        const receipt = await chain<Receipt | null>('eth_getTransactionReceipt', [hash]);
        if (receipt) {
          expect(receipt.transactionHash).toBe(hash);
          expect(receipt.status).toBe('0x1');
          expect(getAddress(receipt.from)).toBe(sender.address);
          const block = await chain<{ hash: string; number: string; transactions: string[] }>(
            'eth_getBlockByHash',
            [receipt.blockHash, false]
          );
          expect(block.hash).toBe(receipt.blockHash);
          expect(block.number).toBe(receipt.blockNumber);
          expect(block.transactions).toContain(hash);
          receipts.push(receipt);
          return receipt;
        }
        await delay(100);
      }
      throw new Error('Transaction receipt did not arrive');
    }
    const balance = (address: string) => chain<string>('eth_getBalance', [address, 'latest']);
    expect(BigInt(await balance(sender.address))).toBeGreaterThan(gasPrice * 1_000_000n);
    expect(BigInt(await balance(recipient.address))).toBe(0n);
    const native = await mined(
      await provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: sender.address,
            to: recipient.address,
            value: '0x11',
            gasPrice: toQuantity(gasPrice),
          },
        ],
      })
    );
    expect(getAddress(native.to!)).toBe(recipient.address);
    expect(BigInt(await balance(recipient.address))).toBe(17n);
    expect(signed[0].type).toBe(0);
    expect(signed[0].gasPrice).toBe(gasPrice);
    expect(signed[0].value).toBe(17n);
    expect(quotes).toBe(0);

    const { token, bytecode } = wrappedPax();
    const deployment = await mined(
      await provider.request({
        method: 'eth_sendTransaction',
        params: [{ from: sender.address, data: bytecode }],
      })
    );
    assert.ok(deployment.contractAddress);
    const tokenAddress = getAddress(deployment.contractAddress);
    expect(await chain<string>('eth_getCode', [tokenAddress, 'latest'])).not.toBe('0x');
    async function tokenBalance(address: string): Promise<bigint> {
      const value = await chain<string>('eth_call', [
        { to: tokenAddress, data: token.encodeFunctionData('balanceOf', [address]) },
        'latest',
      ]);
      return token.decodeFunctionResult('balanceOf', value)[0] as bigint;
    }
    await mined(
      await provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: sender.address,
            to: tokenAddress,
            data: token.encodeFunctionData('deposit'),
            value: '0x3e8',
          },
        ],
      })
    );
    expect(await tokenBalance(sender.address)).toBe(1000n);
    expect(await tokenBalance(recipient.address)).toBe(0n);
    const tokenSend = await mined(
      await provider.request({
        method: 'eth_sendTransaction',
        params: [
          {
            from: sender.address,
            to: tokenAddress,
            data: token.encodeFunctionData('transfer', [recipient.address, 37n]),
          },
        ],
      })
    );
    expect(getAddress(tokenSend.to!)).toBe(tokenAddress);
    expect(await tokenBalance(sender.address)).toBe(963n);
    expect(await tokenBalance(recipient.address)).toBe(37n);
    const transferLog = tokenSend.logs.find(
      (log) =>
        getAddress(log.address) === tokenAddress &&
        log.topics[0] === token.getEvent('Transfer')!.topicHash
    );
    assert.ok(transferLog);
    const transfer = token.parseLog(transferLog);
    assert.ok(transfer);
    expect(getAddress(transfer.args.src)).toBe(sender.address);
    expect(getAddress(transfer.args.dst)).toBe(recipient.address);
    expect(transfer.args.wad).toBe(37n);
    expect(signed.slice(0, 4).map((transaction) => transaction.nonce)).toEqual([0, 1, 2, 3]);
    for (const transaction of signed.slice(0, 4)) {
      expect(transaction.from).toBe(sender.address);
      expect(transaction.chainId).toBe(125n);
    }
    expect(signed.slice(1, 4).map((transaction) => transaction.type)).toEqual([2, 2, 2]);
    expect(nodeErrors).toEqual([]);

    const poor = device(recipient);
    for (const gas of [undefined, '0x5208']) {
      const accesses = keys.length;
      const before = signed.length;
      const failure = await poor
        .request({
          method: 'eth_sendTransaction',
          params: [
            {
              from: recipient.address,
              to: sender.address,
              value: gas === undefined ? toQuantity(await balance(recipient.address)) : '0x0',
              ...(gas === undefined ? {} : { gas }),
            },
          ],
        })
        .then(
          () => {
            throw new Error('A send without the network fee must be refused');
          },
          (error: unknown) => error
        );
      const refusal = nodeErrors.at(-1);
      assert.ok(refusal);
      expect(refusal.method).toBe(
        gas === undefined ? 'eth_estimateGas' : 'eth_sendRawTransaction'
      );
      expect(failure).toBeInstanceOf(LocalProviderError);
      const reason = failure as LocalProviderError;
      expect(reason.code).toBe(refusal.error.code);
      expect(reason.code).not.toBe(-32602);
      expect(reason.code).not.toBe(4001);
      expect(reason.message).toBe(refusal.error.message);
      expect(reason.message).toMatch(/insufficient funds/i);
      expect(reason.data).toEqual(refusal.error.data);
      expect(keys.length - accesses).toBe(gas === undefined ? 0 : 1);
      expect(signed.length - before).toBe(gas === undefined ? 0 : 1);
    }
    expect(nodeErrors).toHaveLength(2);
    expect(BigInt(await balance(recipient.address))).toBe(17n);
    expect(await chain<string>('eth_getTransactionCount', [recipient.address, 'pending'])).toBe(
      '0x0'
    );
    expect(
      await chain<Receipt | null>('eth_getTransactionReceipt', [signed[4].hash])
    ).toBeNull();
    expect(keys).toHaveLength(5);
    expect(approvals).toHaveLength(6);
    expect(quotes).toBe(5);
    for (const key of keys) expect(key).toEqual(new Uint8Array(32));
    writeFileSync(
      join(directory, 'chain-evidence.json'),
      JSON.stringify({ receipts, nodeErrors }),
      { mode: 0o600 }
    );
  } finally {
    node.destroy();
    for (const key of keys) key.fill(0);
  }
}

test(
  local_native_and_token_send_execute_on_the_test_chain.name,
  local_native_and_token_send_execute_on_the_test_chain
);
