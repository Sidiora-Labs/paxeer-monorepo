import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { createSiweMessage } from 'viem/siwe';
import { getAddress } from 'viem';
import * as auth from './auth';
import type { AuthChallenge } from './auth';

const A = getAddress('0x0000000000000000000000000000000000000001');
const ORIGIN = 'https://launch.example';
const NEW_STATEMENT = 'Sign in to incipio.';
const OLD_STATEMENT = 'Sign in to Sidiora.';

function challengeWith(statement: string): AuthChallenge {
  const issued = new Date(); const expiry = new Date(issued.getTime() + 300000);
  const c: AuthChallenge = { challengeId: '00000000-0000-4000-8000-000000000001', wallet: A, nonce: 'ab'.repeat(32), domain: 'launch.example', uri: ORIGIN, chainId: '125', purpose: 'login', issuedAt: issued.toISOString(), expiresAt: expiry.toISOString(), message: '' };
  c.message = createSiweMessage({ domain: c.domain, address: A, uri: c.uri, version: '1', chainId: 125, nonce: c.nonce, issuedAt: issued, expirationTime: expiry, statement, requestId: c.challengeId });
  return c;
}

test('signInAcceptsTheOldAndTheNewStatementOnly', () => {
  // The gateway is released after the web. Until every gateway issues the new statement the web accepts
  // the old one too; dropping it later is one edit of this list.
  const statements = (auth as Record<string, unknown>).LOGIN_STATEMENTS;
  expect(statements).toEqual([NEW_STATEMENT, OLD_STATEMENT]);
  for (const statement of [NEW_STATEMENT, OLD_STATEMENT]) {
    const challenge = challengeWith(statement);
    const review = auth.validateLoginChallenge(challenge, ORIGIN, A, statements as readonly string[]);
    // The wallet is shown exactly what the gateway sent.
    expect(review.message).toBe(challenge.message);
    expect(review.message).toContain(`\n\n${statement}\n\n`);
  }
  for (const other of ['Sign in to Incipio.', 'Sign in to incipio', 'Sign in to Sidiora Launch.', 'Sign in to KindleLaunch.', 'Authorize a withdrawal.', `${NEW_STATEMENT} ${OLD_STATEMENT}`]) {
    expect(() => auth.validateLoginChallenge(challengeWith(other), ORIGIN, A, statements as readonly string[]), other).toThrow();
  }
});

test('signInCallersCheckTheStatementList', () => {
  // The sign-in modal, the profile's account session and the session client all check one list.
  const src = join(dirname(fileURLToPath(import.meta.url)), '../..');
  for (const file of ['shell/sign-in-modal.tsx', 'widgets/profile/use-account-session.ts', 'core/wallet-sdk/auth.ts']) {
    const source = readFileSync(join(src, file), 'utf8');
    expect(source, file).toContain('LOGIN_STATEMENTS');
    const literals = source.match(/'Sign in to [^'\n]*\.'/g) ?? [];
    expect(literals, file).toEqual(file === 'core/wallet-sdk/auth.ts' ? [`'${NEW_STATEMENT}'`, `'${OLD_STATEMENT}'`] : []);
  }
});
