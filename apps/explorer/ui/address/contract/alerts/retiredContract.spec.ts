import { describe, expect, it } from 'vitest';

import { getRetiredContractReplacement } from './retiredContract';

const replacement = 'bb82d74e071e03d8e68f1d78fae9efe8b6b7a723';
const runtime = `0x63da9d2e3160e01b60005273${ replacement }60045260246000fd`;

describe('getRetiredContractReplacement', () => {
  it('extracts the replacement from the complete runtime', () => {
    expect(getRetiredContractReplacement(runtime)).toBe(`0x${ replacement }`);
  });

  it('rejects one byte more or less', () => {
    expect(getRetiredContractReplacement(`${ runtime }00`)).toBeUndefined();
    expect(getRetiredContractReplacement(runtime.slice(0, -2))).toBeUndefined();
  });

  it('rejects another selector', () => {
    expect(getRetiredContractReplacement(runtime.replace('da9d2e31', 'da9d2e32'))).toBeUndefined();
  });

  it('rejects a zero replacement', () => {
    expect(getRetiredContractReplacement(`0x63da9d2e3160e01b60005273${ '0'.repeat(40) }60045260246000fd`)).toBeUndefined();
  });

  it('rejects empty, malformed and missing code', () => {
    expect(getRetiredContractReplacement('0x')).toBeUndefined();
    expect(getRetiredContractReplacement('')).toBeUndefined();
    expect(getRetiredContractReplacement(runtime.slice(2))).toBeUndefined();
    expect(getRetiredContractReplacement('0xnot-code')).toBeUndefined();
  });
});
