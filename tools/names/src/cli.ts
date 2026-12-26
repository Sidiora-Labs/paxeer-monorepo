#!/usr/bin/env node
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { namehash, normalize, NAMES_RESOLVER } from '@sidioralabs/paxeer-names';
import { getAddress, isAddress, type Hex } from 'viem';
import { CommandError, inspect, reasons, selectHeaders } from './network.ts';
import { publish } from './publish.ts';
import { register } from './register.ts';
import { verify } from './verify.ts';

async function readKey(path: string): Promise<Hex> {
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || (stat.mode & 0o7777) !== 0o600 || stat.size > 128)
        throw new CommandError('Private key file must be a regular file with mode 0600');
      const key = (await file.readFile('utf8')).trim();
      if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new CommandError('Invalid private key file');
      return key as Hex;
    } finally {
      await file.close();
    }
  } catch (error) {
    if (error instanceof CommandError) throw error;
    throw new CommandError('Cannot read --key-file');
  }
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  const usage = `Usage: paxnames <inspect|verify|publish|register> --name NAME --rpc URL
For inspect, verify and publish, supply exactly one header source:
  --header-rpc URL     Independent EVM RPC (NAMES_HEADER_RPC_URL)
  --consensus-rpc URL  Trusted consensus RPC (NAMES_CONSENSUS_RPC_URL)
  --allow-same-origin  Only for a node you operate and trust for both roles`;
  if (command === '--help' || command === '-h' || args.includes('--help')) {
    console.log(usage);
    return;
  }
  if (!command || !['inspect', 'verify', 'publish', 'register'].includes(command))
    throw new CommandError(usage);
  const { values } = parseArgs({
    args,
    strict: true,
    allowPositionals: false,
    options: {
      dir: { type: 'string' },
      name: { type: 'string' },
      'bucket-url': { type: 'string' },
      's3-endpoint': { type: 'string' },
      's3-bucket': { type: 'string' },
      region: { type: 'string' },
      rpc: { type: 'string' },
      'consensus-rpc': { type: 'string' },
      'header-rpc': { type: 'string' },
      'allow-same-origin': { type: 'boolean' },
      resolver: { type: 'string' },
      'key-file': { type: 'string' },
      owner: { type: 'string' },
      duration: { type: 'string' },
    },
  });
  function required(key: keyof typeof values): string {
    const value = values[key];
    if (typeof value !== 'string' || !value) throw new CommandError(`Missing --${key}`);
    return value;
  }
  const input = required('name');
  let name: string;
  try {
    name = normalize(input);
    if (!name.endsWith('.pax') || name.split('.').length > 10) throw new Error();
  } catch {
    throw new CommandError('Invalid .pax name');
  }
  if (values.resolver && ![NAMES_RESOLVER, '0x1028'].includes(values.resolver.toLowerCase()))
    throw new CommandError('Only the native resolver at 0x1028 is supported');
  const shared = {
    name,
    rpcUrl: required('rpc'),
    resolver: NAMES_RESOLVER,
    consensusRpcUrl: values['consensus-rpc'],
    headerRpcUrl: values['header-rpc'],
    allowSameOrigin: values['allow-same-origin'],
  };
  if (command !== 'register') selectHeaders(shared);
  if (command === 'inspect') {
    const result = await inspect(shared);
    const reason = result.status === 'unresolved' ? result.reason : null;
    const alive = !reason || reason === 'no_digest' || reason === 'resolver_elsewhere';
    console.log(
      JSON.stringify({
        chainId: 125,
        name,
        node: namehash(name),
        height: String(result.height),
        provenTime: String(result.provenTime),
        owner: alive ? result.owner : null,
        expiry: String(result.expiry),
        endTime: String(result.endTime),
        alive,
        resolver: alive ? result.resolver : null,
        site: result.status === 'resolved' ? result.resolution.digest : null,
        reason,
        message: reason ? reasons[reason] : null,
      })
    );
    return;
  }
  if (command === 'register') {
    if (values.owner && !isAddress(values.owner)) throw new CommandError('Invalid --owner');
    if (values.duration !== undefined && !/^[1-9][0-9]{0,77}$/.test(values.duration))
      throw new CommandError('Invalid --duration in seconds');
    const result = await register({
      ...shared,
      privateKey: await readKey(required('key-file')),
      owner: values.owner ? getAddress(values.owner) : undefined,
      duration: BigInt(values.duration ?? 31536000),
    });
    console.log(JSON.stringify(result));
    return;
  }
  const publicBaseUrl = required('bucket-url');
  if (command === 'verify') {
    const mismatches = await verify({ ...shared, publicBaseUrl });
    console.log(JSON.stringify(mismatches));
    if (mismatches.length) process.exitCode = 1;
    return;
  }
  const privateKey = await readKey(required('key-file'));
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;
  if (!accessKeyId || !secretAccessKey)
    throw new CommandError('AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY are required');
  const result = await publish({
    ...shared,
    dir: required('dir'),
    privateKey,
    bucket: {
      endpoint: required('s3-endpoint'),
      region: required('region'),
      bucket: required('s3-bucket'),
      publicBaseUrl,
      credentials: { accessKeyId, secretAccessKey, sessionToken: process.env.AWS_SESSION_TOKEN },
    },
  });
  console.log(JSON.stringify(result));
}

main().catch((error: unknown) => {
  const message =
    error instanceof CommandError
      ? error.message
      : error instanceof Error && 'code' in error && String(error.code).startsWith('ERR_PARSE_ARGS')
        ? 'Invalid command options'
        : 'Cannot complete operation. Check network and storage access';
  console.error(`paxnames: ${message}`);
  process.exitCode = 1;
});
