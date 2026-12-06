import { randomBytes } from 'node:crypto';
import { getAddress, verifyMessage, type Hex } from 'viem';
import { createSiweMessage } from 'viem/siwe';
import type { ConnectStore } from '../db/store.js';

export class SiweService {
  constructor(private readonly store: ConnectStore, private readonly now = () => new Date()) {}
  async challenge(address: string) {
    const owner = getAddress(address);
    const nonce = randomBytes(24).toString('hex');
    const issuedAt = this.now();
    const expirationTime = new Date(issuedAt.getTime() + 10 * 60_000);
    const message = createSiweMessage({
      address: owner, domain: 'link.paxportwallet.com', uri: 'https://link.paxportwallet.com',
      version: '1', chainId: 125, nonce, issuedAt, expirationTime,
      statement: 'Sign in to your wallet connections.',
    });
    await this.store.query('INSERT INTO connect_challenges(nonce, owner, message, expires_at) VALUES ($1,$2,$3,$4)',
      [nonce, owner, message, expirationTime]);
    return { message, nonce, expires_at: expirationTime.toISOString() };
  }
  async verify(message: string, signature: Hex) {
    const result = await this.store.query<{ owner: string; nonce: string }>(
      'SELECT owner, nonce FROM connect_challenges WHERE message=$1 AND consumed_at IS NULL AND expires_at > $2',
      [message, this.now()]);
    const challenge = result.rows[0];
    let valid = false;
    if (challenge) {
      try { valid = await verifyMessage({ address: getAddress(challenge.owner), message, signature }); }
      catch { valid = false; }
    }
    if (!challenge || !valid) {
      throw Object.assign(new Error('Invalid sign-in proof.'), { statusCode: 401 });
    }
    const used = await this.store.query('UPDATE connect_challenges SET consumed_at=$2 WHERE nonce=$1 AND consumed_at IS NULL AND expires_at > $2 RETURNING nonce',
      [challenge.nonce, this.now()]);
    if (!used.rowCount) throw Object.assign(new Error('Sign-in challenge expired or already used.'), { statusCode: 401 });
    return challenge.owner;
  }
}
