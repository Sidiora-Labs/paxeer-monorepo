import { createHash } from 'node:crypto';
import { normalize, parseManifest } from '@sidioralabs/paxeer-names';
import type { Address } from 'viem';
import { CommandError, inspect, reasons } from './network.ts';

export type VerifyOptions = {
  name: string;
  rpcUrl: string;
  resolver?: Address;
  consensusRpcUrl?: string;
  publicBaseUrl: string;
};

export type Mismatch = { path: string; expected: string; actual: string | null };

export async function verify(options: VerifyOptions): Promise<Mismatch[]> {
  const { name, publicBaseUrl } = options;
  const siteName = normalize(name);
  const result = await inspect(options);
  if (result.status === 'unresolved') throw new CommandError(reasons[result.reason]);
  const { digest } = result.resolution;
  const baseUrl = publicBaseUrl.replace(/\/+$/, '');
  const manifestPath = `manifests/${digest.slice(2)}.json`;
  const response = await fetch(`${baseUrl}/${manifestPath}`);
  if (!response.ok) throw new CommandError(`Cannot fetch manifest: HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== digest.slice(2)) {
    return [{ path: manifestPath, expected: digest.slice(2), actual }];
  }
  const manifest = parseManifest(bytes);
  if (manifest.name !== siteName)
    throw new CommandError('Manifest name differs from the requested name');
  const mismatches: Mismatch[] = [];
  for (const [path, entry] of Object.entries(manifest.entries)) {
    const object = await fetch(`${baseUrl}/objects/${entry.sha256.toLowerCase()}`);
    if (!object.ok) {
      mismatches.push({ path, expected: entry.sha256.toLowerCase(), actual: null });
      continue;
    }
    const objectBytes = new Uint8Array(await object.arrayBuffer());
    const actual = createHash('sha256').update(objectBytes).digest('hex');
    if (actual !== entry.sha256.toLowerCase() || objectBytes.length !== entry.size) {
      mismatches.push({ path, expected: entry.sha256.toLowerCase(), actual });
    }
  }
  return mismatches;
}
