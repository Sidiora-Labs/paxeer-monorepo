const PREFIX = '63da9d2e3160e01b60005273';
const SUFFIX = '60045260246000fd';

export function parseRetiredContract(code: string): { replacement?: string } | undefined {
  if (!/^0x[0-9a-f]{80}$/i.test(code)) {
    return;
  }

  const normalized = code.slice(2).toLowerCase();

  if (!normalized.startsWith(PREFIX) || !normalized.endsWith(SUFFIX)) {
    return;
  }

  const replacement = normalized.slice(PREFIX.length, -SUFFIX.length);
  return /^0+$/.test(replacement) ? {} : { replacement: `0x${ replacement }` };
}
