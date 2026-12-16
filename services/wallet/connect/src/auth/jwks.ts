import { createPublicKey } from 'node:crypto';
import { exportJWK, importPKCS8, importSPKI } from 'jose';

export async function loadTokenKeys(pem: string, kid: string) {
  const privateKey = await importPKCS8(pem, 'ES256');
  const publicPem = createPublicKey(pem).export({ type: 'spki', format: 'pem' }).toString();
  const publicKey = await importSPKI(publicPem, 'ES256');
  const jwk = { ...await exportJWK(publicKey), kid, alg: 'ES256', use: 'sig' };
  if (jwk.crv !== 'P-256') throw new Error('An ES256 token key is required.');
  return { privateKey, publicKey, jwks: { keys: [jwk] } };
}
