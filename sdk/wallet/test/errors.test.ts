import ts from 'typescript';
import { expect, test } from 'vitest';
import {
  GatewayRefusalError,
  NonceGapError,
  NonceUsedError,
  ProviderRpcError,
  UserRejectedRequestError,
  gatewayRefusal,
} from '../src/errors.js';

function unauthorized_reasons_exclude_custody_not_supported(): void {
  const errorsPath = decodeURIComponent(new URL('../src/errors.ts', import.meta.url).pathname);
  const program = ts.createProgram([errorsPath], {
    noEmit: true,
    strict: true,
    target: ts.ScriptTarget.ES2022,
    types: [],
  });
  const source = program.getSourceFile(errorsPath);
  if (!source) throw new Error('errors.ts was not loaded');
  const declaration = source.statements.find(
    (statement): statement is ts.TypeAliasDeclaration =>
      ts.isTypeAliasDeclaration(statement) && statement.name.text === 'UnauthorizedReason'
  );
  if (!declaration) throw new Error('UnauthorizedReason was not declared');
  const reasonType = program.getTypeChecker().getTypeFromTypeNode(declaration.type);
  if (!reasonType.isUnion()) throw new Error('UnauthorizedReason must be a union');
  const reasons = reasonType.types.map((member) => {
    if (!member.isStringLiteral())
      throw new Error('UnauthorizedReason must contain string literals');
    return member.value;
  });

  expect(reasons).not.toContain('custody_not_supported');
  expect(reasons).toEqual([
    'not_connected',
    'no_token',
    'session_changed',
    'account_mismatch',
    'missing_construction',
    'unknown_construction',
    'digest_mismatch',
  ]);
}

test(
  'unauthorized_reasons_exclude_custody_not_supported',
  unauthorized_reasons_exclude_custody_not_supported
);

function nonce_gap_and_nonce_used_are_typed_errors_with_the_expected_nonce(): void {
  for (const expected_nonce of [0, 12, Number.MAX_SAFE_INTEGER - 1]) {
    const gapBody = {
      error: 'nonce_gap',
      message: 'The supplied nonce is above the next available nonce.',
      expected_nonce,
      supplied_nonce: expected_nonce + 1,
    };
    const usedBody = {
      error: 'nonce_used',
      message: 'The supplied nonce has already been used.',
      expected_nonce,
    };
    const gap = gatewayRefusal(409, JSON.parse(JSON.stringify(gapBody)));
    const used = gatewayRefusal(409, JSON.parse(JSON.stringify(usedBody)));
    expect(gap).toBeInstanceOf(NonceGapError);
    expect(used).toBeInstanceOf(NonceUsedError);
    expect(gap).toMatchObject({
      name: 'NonceGapError',
      reason: 'nonce_gap',
      expected_nonce,
      supplied_nonce: expected_nonce + 1,
    });
    expect(used).toMatchObject({ name: 'NonceUsedError', reason: 'nonce_used', expected_nonce });
    for (const [error, body] of [
      [gap, gapBody],
      [used, usedBody],
    ] as const) {
      expect(error).toBeInstanceOf(GatewayRefusalError);
      expect(error).toBeInstanceOf(ProviderRpcError);
      expect(error).not.toBeInstanceOf(UserRejectedRequestError);
      expect(error.code).not.toBe(4001);
      expect(error.status).toBe(409);
      expect(error.message).toBe(body.message);
      expect(error.body).toEqual(body);
      if (!(error instanceof NonceGapError || error instanceof NonceUsedError))
        throw new Error('nonce refusal must carry the expected nonce');
      expect(typeof error.expected_nonce).toBe('number');
      expect(error.expected_nonce).toBe(expected_nonce);
    }
  }
  for (const expected_nonce of [undefined, null, '12', -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    for (const code of ['nonce_gap', 'nonce_used']) {
      const error = gatewayRefusal(409, { error: code, expected_nonce, supplied_nonce: 13 });
      expect(error).not.toBeInstanceOf(NonceGapError);
      expect(error).not.toBeInstanceOf(NonceUsedError);
      expect(error.body).toEqual({ error: code, expected_nonce, supplied_nonce: 13 });
    }
  }
  expect(gatewayRefusal(409, { error: 'nonce_gap', expected_nonce: 12 })).not.toBeInstanceOf(
    NonceGapError
  );
  expect(gatewayRefusal(500, { error: 'nonce_used', expected_nonce: 12 })).not.toBeInstanceOf(
    NonceUsedError
  );
  expect(gatewayRefusal(409, { error: 'send_failed', expected_nonce: 12 })).toMatchObject({
    reason: 'send_failed',
  });
}

test(
  nonce_gap_and_nonce_used_are_typed_errors_with_the_expected_nonce.name,
  nonce_gap_and_nonce_used_are_typed_errors_with_the_expected_nonce
);
