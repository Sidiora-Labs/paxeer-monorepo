import { writeFileSync } from 'node:fs';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const destination = process.argv[2];
if (!destination) throw new Error('private account file is required');
const accounts = Array.from({ length: 12 }, () => {
  const privateKey = generatePrivateKey();
  return { privateKey, address: privateKeyToAccount(privateKey).address };
});
writeFileSync(destination, JSON.stringify(accounts), { mode: 0o600, flag: 'wx' });
