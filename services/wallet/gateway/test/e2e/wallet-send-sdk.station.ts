import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { Hex } from 'viem';
import { makePki } from './attestors.js';
import { assertProcessRunning, reservePort, stopPortProcess } from '../support/ports.js';

export async function startSendBindingStation(
  directory: string,
  rpcUrl: string,
  privateKey: Hex,
) {
  const pki = makePki(['rpc']);
  const certificate = pki.node('rpc');
  const server = createServer(
    { cert: readFileSync(certificate.cert), key: readFileSync(certificate.key) },
    async (req, res) => {
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.from(chunk));
        const response = await fetch(rpcUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: Buffer.concat(chunks),
          signal: AbortSignal.timeout(8_000),
        });
        const body = Buffer.from(await response.arrayBuffer());
        res.writeHead(response.status, {
          'content-type': response.headers.get('content-type') ?? 'application/json',
          'content-length': body.length,
        });
        res.end(body);
      } catch {
        res.writeHead(502);
        res.end();
      }
    },
  );
  let child: ChildProcess | undefined;
  const logs: string[] = [];
  const stop = async () => {
    await stopPortProcess(child);
    server.closeIdleConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    rmSync(pki.dir, { recursive: true, force: true });
  };
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const reservation = await reservePort();
  const url = `http://127.0.0.1:${reservation.port}`;
  try {
    const config = join(directory, 'station.json');
    writeFileSync(
      config,
      JSON.stringify({
        listen: `127.0.0.1:${reservation.port}`,
        chain_id: 125,
        endpoints: [`https://127.0.0.1:${(server.address() as AddressInfo).port}`],
        paymaster: '0x4444444444444444444444444444444444444444',
        token: '0x21f7b20a555199fa73A238B1a91FD0f549068fEe',
        decimals: 6,
        max_rate_age: 300,
        spread_bps: 500,
        margin_bps: 100,
        per_quote_limit: 10 ** 18,
        per_account_limit: 2 * 10 ** 18,
        per_interval_limit: 3 * 10 ** 18,
        interval_seconds: 60,
        balance_floor: 10 ** 16,
        relayer_key_env: 'WALLET_SEND_SPONSOR_KEY',
        gas_limit: 1_000_000,
        max_priority_fee_per_gas: 0,
      }),
      { mode: 0o600 },
    );
    await reservation.release();
    child = spawn(
      join(directory, 'station-target/debug/paxeer-gas-station'),
      ['--config', config, '--journal', join(directory, 'station.journal')],
      {
        env: {
          ...process.env,
          WALLET_SEND_SPONSOR_KEY: privateKey,
          SSL_CERT_FILE: pki.caFile,
          GAS_STATION_PAYMASTER: '0x4444444444444444444444444444444444444444',
          GAS_STATION_DID_GAS_LIMIT: '10000000',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    child.stdout!.on('data', (chunk: Buffer) => logs.push(chunk.toString('utf8')));
    child.stderr!.on('data', (chunk: Buffer) => logs.push(chunk.toString('utf8')));
    child.on('error', (error) => logs.push(error.message));
    const deadline = Date.now() + 30_000;
    while (!logs.join('').includes('gas station ready')) {
      assertProcessRunning(child, logs);
      assert.ok(Date.now() < deadline, 'binding station readiness');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return { url, stop, logs };
  } catch (error) {
    await reservation.release();
    await stop();
    throw error;
  }
}
