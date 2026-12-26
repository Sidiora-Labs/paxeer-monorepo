// @vitest-environment jsdom

import { expect, it } from 'vitest';

import { DEFAULT_VALUES, prepareRequestBody } from './utils';

it.each([ 'flattened-code', 'standard-input', 'multi-part', 'vyper-code', 'vyper-standard-input', 'vyper-multi-part' ] as const)(
  'sends the deployed name and only a provided path for %s',
  (method) => {
    const fields = { ...DEFAULT_VALUES[method], name: 'Token' };
    const filePath = method.startsWith('vyper') ? 'contracts/Token.vy' : 'contracts/Token.sol';
    const body = prepareRequestBody({ ...fields, file_path: filePath });
    const withoutPath = prepareRequestBody(fields);
    if (body instanceof FormData && withoutPath instanceof FormData) {
      expect(body.get('contract_name')).toBe(fields.name);
      expect(body.get('file_path')).toBe(filePath);
      expect(withoutPath.has('file_path')).toBe(false);
    } else {
      expect(body).toMatchObject({ contract_name: fields.name, file_path: filePath });
      expect(JSON.stringify(withoutPath)).not.toContain('file_path');
    }
  },
);
