import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { keccak256, type Hex } from 'viem';
import { RpcPool } from '../../src/rpc/pool.js';
import { TestChain } from './chain.js';

export interface NodeCall {
  id: number;
  method: string;
  params: unknown[];
}

export class PendingRefusingNode {
  readonly chain = new TestChain(125);
  readonly calls: NodeCall[] = [];
  readonly parameterlessMethods = new Set<string>();
  readonly errors: unknown[] = [];
  readonly latest = new Map<string, number>();
  dropBroadcast = false;
  broadcastRefusal: string | undefined;
  failReceipts = false;
  beforeCall?: (call: NodeCall) => Promise<void>;
  private server?: Server;
  url = '';
  rpc!: RpcPool;

  async start(timeoutMs = 1000): Promise<void> {
    await this.chain.start();
    this.server = createServer(async (req, res) => {
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.from(chunk));
        type Request = Omit<NodeCall, 'params'> & { params?: unknown[] };
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Request | Request[];
        const handle = async (request: Request): Promise<unknown> => {
          if (request.params === undefined) this.parameterlessMethods.add(request.method);
          const call: NodeCall = { ...request, params: request.params ?? [] };
          this.calls.push(call);
          const refuse = (message: string) => ({
            jsonrpc: '2.0',
            id: call.id,
            error: { code: -32000, message },
          });
          if (call.params.includes('pending')) return refuse('pending served by sequencer');
          await this.beforeCall?.(call);
          if (call.method === 'eth_sendRawTransaction') {
            if (this.dropBroadcast) {
              req.socket.destroy();
              return;
            }
            if (this.broadcastRefusal) return refuse(this.broadcastRefusal);
          }
          if (call.method === 'eth_getTransactionReceipt' && this.failReceipts)
            return refuse('receipt read unavailable');
          if (call.method === 'eth_getTransactionCount') {
            const value = this.latest.get(String(call.params[0]).toLowerCase());
            if (value !== undefined)
              return { jsonrpc: '2.0', id: call.id, result: `0x${value.toString(16)}` };
          }
          const upstream = await fetch(this.chain.url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(call),
          });
          return upstream.json();
        };
        const answer = Array.isArray(body)
          ? await Promise.all(body.map(handle))
          : await handle(body);
        if (res.destroyed) return;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(answer));
      } catch (error) {
        this.errors.push(error);
        res.destroy();
      }
    });
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(0, '127.0.0.1', resolve);
    });
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    this.rpc = new RpcPool({
      urls: [this.url],
      sequencerUrl: this.url,
      chainId: 125,
      lagThresholdBlocks: 20,
      timeoutMs,
      healthIntervalMs: 60_000,
    });
  }
  get sentHashes(): Hex[] {
    return this.calls
      .filter((call) => call.method === 'eth_sendRawTransaction')
      .map((call) => keccak256(call.params[0] as Hex));
  }
  async stop(): Promise<void> {
    this.rpc?.stop();
    this.server?.closeAllConnections();
    if (this.server)
      await new Promise<void>((resolve, reject) =>
        this.server!.close((error) => (error ? reject(error) : resolve()))
      );
    await this.chain.stop();
  }
}

export function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
