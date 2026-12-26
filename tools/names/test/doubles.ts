import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { TestContext } from 'node:test';
import {
  decodeFunctionData,
  encodeAbiParameters,
  keccak256,
  parseTransaction,
  type Hex,
} from 'viem';
import * as sdk from '@sidioralabs/paxeer-names';
import { registrationAbi } from '../src/register.ts';
import { resolverAbi } from '../src/publish.ts';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

export const privateKey = generatePrivateKey();
export const resolver = sdk.NAMES_RESOLVER;
const blockHash = `0x${'22'.repeat(32)}` as const;
const account = privateKeyToAccount(privateKey);
export const abi = [
  {
    type: 'function',
    name: 'setContenthash',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'node', type: 'bytes32' },
      { name: 'hash', type: 'bytes' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'contenthash',
    stateMutability: 'view',
    inputs: [{ name: 'node', type: 'bytes32' }],
    outputs: [{ name: '', type: 'bytes' }],
  },
] as const;

async function body(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

async function listen(server: Server): Promise<string> {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return `http://127.0.0.1:${address.port}`;
}

async function close(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
  });
}

export async function startS3(t: TestContext) {
  const stored = new Map<string, Buffer>();
  const requests: {
    method: string;
    key: string;
    conditional?: string;
    cache?: string;
    type?: string;
  }[] = [];
  const raceKeys = new Set<string>();
  let headStatus: number | undefined;
  const s3 = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url!, 'http://localhost');
      if (!url.pathname.startsWith('/sites/')) {
        response.writeHead(404).end();
        return;
      }
      const key = decodeURIComponent(url.pathname.slice('/sites/'.length));
      requests.push({
        method: request.method!,
        key,
        conditional: request.headers['if-none-match'],
        cache: request.headers['cache-control'],
        type: request.headers['content-type'],
      });
      if (request.method === 'HEAD' || request.method === 'GET') {
        const bytes = stored.get(key);
        if (request.method === 'HEAD' && headStatus !== undefined) {
          response.writeHead(headStatus).end();
        } else if (!bytes) {
          response.writeHead(404).end();
        } else {
          response
            .writeHead(200, { 'content-length': bytes.length })
            .end(request.method === 'HEAD' ? undefined : bytes);
        }
      } else if (request.method === 'PUT') {
        const bytes = await body(request);
        if (raceKeys.delete(key)) stored.set(key, bytes);
        if (request.headers['if-none-match'] === '*' && stored.has(key)) {
          response
            .writeHead(412, { 'content-type': 'application/xml' })
            .end('<Error><Code>PreconditionFailed</Code></Error>');
          return;
        }
        if (request.headers['if-none-match'] !== '*') {
          response.writeHead(400).end();
          return;
        }
        stored.set(key, bytes);
        response.writeHead(200, { etag: '"stored"' }).end();
      } else {
        response.writeHead(405).end();
      }
    })().catch((error: unknown) => {
      response.writeHead(500).end(String(error));
    });
  });
  t.after(() => close(s3));
  const endpoint = await listen(s3);
  return {
    endpoint,
    stored,
    requests,
    raceKeys,
    setHeadStatus(status: number) {
      headStatus = status;
    },
  };
}

export type StorageProofVector = {
  name: string;
  address: string;
  slot: string;
  height: number;
  value: Hex;
  app_hash: string;
  proof_ops: { type: string; key: `0x${string}`; data: `0x${string}` }[];
};

export async function startRpc(t: TestContext, vector?: StorageProofVector) {
  const transactions: { to: string; data: Hex; hash: Hex; raw: Hex }[] = [];
  const records = new Map<string, Hex>();
  const calls: string[] = [];
  const headerHeights: bigint[] = [];
  let reverted = false;
  let proofValue: Hex | undefined;
  const path = import.meta.url.endsWith('.ts') ? '../../../' : '../../../../';
  const { proofTree, liveWords } = await import(
    new URL(path + 'sdk/names/test/storage.mjs', import.meta.url).href
  );
  const state = {
    reserved: true,
    sequencerOnly: false,
    chainId: 'hyperpax_125-1',
    mismatchedHeader: false,
    governance: account.address,
    expiry: 0n,
    price: 0n,
    balance: 10n ** 20n,
    recipient: '',
    reverse: -1,
    recordsApproval: false,
    tokenApproval: false,
    refuseSimulation: false,
    simulations: 0,
    paused: false,
    frozen: false,
    inactive: false,
    time: 80,
    owner: account.address,
    foreign: false,
    fixed: false,
  };
  const height = vector?.height ?? 8;
  function tree() {
    const name = vector?.name ?? 'example.pax';
    const node = sdk.namehash(name);
    const digest = state.fixed
      ? vector!.value
      : sdk.decodeContenthash(records.get(node) ?? '0x')?.digest;
    const words = liveWords(sdk, name, digest ?? 0n, state.owner);
    if (!digest) words.delete(sdk.contenthashSlot(node));
    if (state.foreign) words.set(sdk.nodeResolverSlot(node), 5n);
    if (state.inactive) words.clear();
    return proofTree(words);
  }
  const rpc = createServer((request, response) => {
    void (async () => {
      if (request.method === 'GET') {
        // Advance through the entire search window without waiting for new commits.
        const advance = state.mismatchedHeader ? 12 * Math.min(headerHeights.length, 2) : 0;
        const requested =
          request.url === '/commit'
            ? height + 1 + advance
            : Number(new URL(request.url!, 'http://localhost').searchParams.get('height'));
        if (state.mismatchedHeader) assert.ok(requested >= 2 && requested <= height + 25);
        else assert.ok(requested === height || requested === height + 1);
        headerHeights.push(BigInt(requested));
        response.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            result: {
              signed_header: {
                header: {
                  height: String(requested),
                  chain_id: state.chainId,
                  time: new Date(1000 * state.time).toISOString(),
                  app_hash: state.mismatchedHeader
                    ? '00'.repeat(32)
                    : tree().appHash.toString('hex').toUpperCase(),
                },
              },
            },
          })
        );
        return;
      }
      const payload = JSON.parse((await body(request)).toString()) as {
        id: number;
        method: string;
        params?: unknown[];
      };
      const params = payload.params ?? [];
      calls.push(payload.method);
      let result: unknown;
      switch (payload.method) {
        case 'eth_chainId':
          result = '0x7d';
          break;
        case 'eth_getTransactionCount':
          if (state.sequencerOnly && params[1] === 'pending') {
            response.writeHead(200, { 'content-type': 'application/json' }).end(
              JSON.stringify({
                jsonrpc: '2.0',
                id: payload.id,
                error: { code: -32000, message: 'pending served by sequencer' },
              })
            );
            return;
          }
          result = `0x${transactions.length.toString(16)}`;
          break;
        case 'eth_getBalance':
          result = `0x${state.balance.toString(16)}`;
          break;
        case 'eth_gasPrice':
          result = '0x3b9aca00';
          break;
        case 'eth_estimateGas':
          result = '0x186a0';
          break;
        case 'eth_maxPriorityFeePerGas':
          result = '0x3b9aca00';
          break;
        case 'eth_blockNumber':
          result = `0x${height.toString(16)}`;
          break;
        case 'eth_getProof':
          assert.equal(params[0], resolver);
          assert.ok(Array.isArray(params[1]));
          const latestBatch = params[2] === 'latest' && params[1].length > 1;
          if (params.length !== 3 || (!latestBatch && params[2] !== `0x${height.toString(16)}`)) {
            response.writeHead(200, { 'content-type': 'application/json' }).end(
              JSON.stringify({
                jsonrpc: '2.0',
                id: payload.id,
                error: { code: -32602, message: 'Expected the explicit proof height tag' },
              })
            );
            return;
          }
          {
            const proof = tree().proof(params[1]);
            if (proofValue) proof.hexValues[0] = proofValue;
            result = proof;
          }
          break;
        case 'eth_getBlockByNumber':
          result = {
            number: '0x1',
            hash: blockHash,
            parentHash: blockHash,
            timestamp: `0x${state.time.toString(16)}`,
            gasLimit: '0x1c9c380',
            gasUsed: '0x186a0',
            baseFeePerGas: '0x3b9aca00',
            transactions: [],
          };
          break;
        case 'eth_sendRawTransaction': {
          const raw = params[0] as Hex;
          const transaction = parseTransaction(raw);
          assert.equal(transaction.chainId, 125);
          assert.ok(transaction.to);
          assert.ok(transaction.data);
          const decoded = decodeFunctionData({
            abi: [...abi, ...registrationAbi],
            data: transaction.data,
          });
          if (decoded.functionName === 'register') {
            state.recipient = decoded.args[0].owner;
            state.reverse = decoded.args[0].reverseRecord;
          } else if (decoded.functionName !== 'commit') {
            assert.equal(decoded.functionName, 'setContenthash');
            if (decoded.functionName !== 'setContenthash')
              throw new Error('Unexpected transaction');
            const [node, contenthash] = decoded.args;
            if (!reverted) records.set(node, contenthash);
          }
          const hash = keccak256(raw);
          transactions.push({ to: transaction.to, data: transaction.data, hash, raw });
          result = hash;
          break;
        }
        case 'eth_getTransactionReceipt': {
          const transaction = transactions.find((item) => item.hash === params[0]);
          result = transaction
            ? {
                transactionHash: transaction.hash,
                transactionIndex: '0x0',
                blockHash,
                blockNumber: '0x1',
                from: account.address,
                to: transaction.to,
                cumulativeGasUsed: '0x186a0',
                gasUsed: '0x186a0',
                contractAddress: null,
                logs: [],
                logsBloom: `0x${'00'.repeat(256)}`,
                status: reverted ? '0x0' : '0x1',
                effectiveGasPrice: '0x3b9aca00',
                type: '0x2',
              }
            : null;
          break;
        }
        case 'eth_call': {
          const call = params[0] as { to: string; data: Hex };
          assert.equal(call.to.toLowerCase(), resolver.toLowerCase());
          const decoded = decodeFunctionData({
            abi: [...resolverAbi, ...registrationAbi],
            data: call.data,
          });
          const fn = decoded.functionName;
          const values: Record<string, bigint> = {
            minRegistrationDuration: 1n,
            maxRegistrationDuration: 1000n,
            minCommitmentAge: 1n,
            maxCommitmentAge: 100n,
            nameExpires: state.expiry,
            GRACE_PERIOD: 30n,
            commitments: 79n,
          };
          if (fn === 'governance')
            result = encodeAbiParameters([{ type: 'address' }], [state.governance]);
          else if (fn === 'reserved' || fn === 'available')
            result = encodeAbiParameters(
              [{ type: 'bool' }],
              [fn === 'reserved' ? state.reserved : !state.reserved]
            );
          else if (fn in values) result = encodeAbiParameters([{ type: 'uint256' }], [values[fn]!]);
          else if (fn === 'makeCommitment') result = blockHash;
          else if (fn === 'rentPrice')
            result = encodeAbiParameters(
              [{ type: 'uint256' }, { type: 'uint256' }],
              [state.price, 0n]
            );
          else if (fn === 'setContenthash') {
            assert.equal(
              (params[0] as { from: string }).from.toLowerCase(),
              account.address.toLowerCase()
            );
            state.simulations++;
            if (state.refuseSimulation) {
              response.end(
                JSON.stringify({
                  jsonrpc: '2.0',
                  id: payload.id,
                  error: { code: 3, message: 'execution reverted' },
                })
              );
              return;
            }
            result = '0x';
          } else if (fn === 'isRecordsApprovedForAll') {
            assert.deepEqual(
              decoded.args.map((a) => a.toLowerCase()),
              [state.owner.toLowerCase(), account.address.toLowerCase()]
            );
            result = encodeAbiParameters([{ type: 'bool' }], [state.recordsApproval]);
          } else if (fn === 'paused' || fn === 'frozen')
            result = encodeAbiParameters([{ type: 'bool' }], [state[fn]]);
          else if (fn === 'owner' || fn === 'resolver')
            result = encodeAbiParameters(
              [{ type: 'address' }],
              [fn === 'owner' ? state.owner : resolver]
            );
          else if (fn === 'contenthash')
            result = encodeAbiParameters(
              [{ type: 'bytes' }],
              [records.get(decoded.args[0]) ?? '0x']
            );
          else throw new Error('Unexpected call');
          break;
        }
        default:
          response.writeHead(200, { 'content-type': 'application/json' }).end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: payload.id,
              error: { code: -32601, message: `Unexpected method: ${payload.method}` },
            })
          );
          return;
      }
      response
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ jsonrpc: '2.0', id: payload.id, result }));
    })().catch((error: unknown) => {
      response.writeHead(500).end(String(error));
    });
  });
  t.after(() => close(rpc));
  const rpcUrl = await listen(rpc);
  const headers = createServer((request, response) => {
    if (request.method === 'GET') {
      rpc.emit('request', request, response);
      return;
    }
    void body(request).then((data) => {
      const { method, params, id } = JSON.parse(data.toString());
      const tip = '0x' + (height + 1).toString(16);
      const result = method === 'eth_chainId' ? '0x7d'
        : method === 'eth_blockNumber' ? tip
        : method === 'eth_getBlockByNumber' ? {
          number: params[0],
          timestamp: '0x' + state.time.toString(16),
          stateRoot: '0x' + tree().appHash.toString('hex'),
        } : null;
      response.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
    });
  });
  t.after(() => close(headers));
  const headerUrl = await listen(headers);
  return {
    rpcUrl,
    headerUrl,
    state,
    tree,
    transactions,
    records,
    calls,
    headerHeights,
    setReverted() {
      reverted = true;
    },
    setProofValue(value: Hex) {
      proofValue = value;
    },
  };
}
