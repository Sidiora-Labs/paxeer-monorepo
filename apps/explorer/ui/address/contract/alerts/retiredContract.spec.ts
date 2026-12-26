import { describe, expect, it } from 'vitest';

import { parseRetiredContract } from './retiredContract';

const replacement = 'bb82d74e071e03d8e68f1d78fae9efe8b6b7a723';
const runtime = `0x63da9d2e3160e01b60005273${ replacement }60045260246000fd`;

describe('parseRetiredContract', () => {
  it('extracts the replacement from the complete runtime', () => {
    expect(parseRetiredContract(runtime)).toEqual({ replacement: `0x${ replacement }` });
  });

  it('rejects one byte more or less', () => {
    expect(parseRetiredContract(`${ runtime }00`)).toBeUndefined();
    expect(parseRetiredContract(runtime.slice(0, -2))).toBeUndefined();
  });

  it('rejects another selector', () => {
    expect(parseRetiredContract(runtime.replace('da9d2e31', 'da9d2e32'))).toBeUndefined();
  });

  it('recognizes retirement without linking a zero replacement', () => {
    expect(parseRetiredContract(`0x63da9d2e3160e01b60005273${ '0'.repeat(40) }60045260246000fd`)).toEqual({});
  });

  it('rejects empty, malformed and missing code', () => {
    expect(parseRetiredContract('0x')).toBeUndefined();
    expect(parseRetiredContract('')).toBeUndefined();
    expect(parseRetiredContract(runtime.slice(2))).toBeUndefined();
    expect(parseRetiredContract('0xnot-code')).toBeUndefined();
  });
});
