import { SignJWT, jwtVerify } from 'jose';
import { getAddress } from 'viem';
import { loadTokenKeys } from './jwks.js';

export const TOKEN_ISSUER = 'https://link.paxportwallet.com';
export class TokenService {
  private readonly keys;
  constructor(pem: string, private readonly kid: string, private readonly now = () => new Date()) {
    this.keys = loadTokenKeys(pem, kid);
  }
  async jwks() { return (await this.keys).jwks; }
  async issue(address: string) {
    const issued = Math.floor(this.now().getTime() / 1000);
    const expires = issued + 12 * 60 * 60;
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'ES256', kid: this.kid, typ: 'JWT' })
      .setSubject(getAddress(address)).setIssuer(TOKEN_ISSUER).setAudience('paxeer-wallet')
      .setIssuedAt(issued).setExpirationTime(expires).sign((await this.keys).privateKey);
    return { token, address: getAddress(address), expires_at: new Date(expires * 1000).toISOString() };
  }
  async verify(token: string) {
    const { payload } = await jwtVerify(token, (await this.keys).publicKey, {
      algorithms: ['ES256'], issuer: TOKEN_ISSUER, audience: 'paxeer-wallet', currentDate: this.now(),
      requiredClaims: ['sub', 'iat', 'exp'],
    });
    return getAddress(payload.sub!);
  }
}
