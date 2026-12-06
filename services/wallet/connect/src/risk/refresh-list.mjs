import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

const source = 'https://raw.githubusercontent.com/MyEtherWallet/ethereum-lists/master/src/urls/urls-darklist.json';
const response = await fetch(source, { signal: AbortSignal.timeout(30_000) });
if (!response.ok) throw new Error('Phishing list download failed.');
const bytes = Buffer.from(await response.arrayBuffer());
const entries = JSON.parse(bytes.toString('utf8'));
if (!Array.isArray(entries) || entries.length === 0) throw new Error('Invalid phishing list.');
const domains = new Set();
let excludedPaths = 0;
for (const entry of entries) {
  if (typeof entry.id !== 'string') throw new Error('Invalid phishing domain.');
  const url = new URL(entry.id.includes('://') ? entry.id : `https://${entry.id}`);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) {
    throw new Error('Invalid phishing domain.');
  }
  // A reported page does not make every page on its shared host malicious.
  if (url.pathname !== '/' || url.search || url.hash) { excludedPaths++; continue; }
  const hostname = url.hostname.toLowerCase().replace(/\.+$/, '');
  if (!hostname.includes('.') || !/^[a-z0-9.-]+$/.test(hostname)) throw new Error('Invalid phishing domain.');
  domains.add(hostname);
}
if (!domains.size) throw new Error('Empty phishing list.');
const output = JSON.stringify({ source, source_sha256: createHash('sha256').update(bytes).digest('hex'),
  excluded_paths: excludedPaths, domains: [...domains].sort() }, null, 2) + '\n';
if (Buffer.byteLength(output) >= 2_000_000) throw new Error('Phishing list exceeds its file size budget.');
await writeFile(new URL('./phishing-list.json', import.meta.url), output);
