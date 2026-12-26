const PREFIX = '63da9d2e3160e01b60005273';
const SUFFIX = '60045260246000fd';

/** Returns the replacement named by the complete retired-contract runtime. */
export function getRetiredContractReplacement(code: string): string | undefined {
  if (!/^0x[0-9a-f]{80}$/i.test(code)) {
    return;
  }

  const normalized = code.slice(2).toLowerCase();

  if (!normalized.startsWith(PREFIX) || !normalized.endsWith(SUFFIX)) {
    return;
  }

  const replacement = normalized.slice(PREFIX.length, -SUFFIX.length);
  if (/^0+$/.test(replacement)) {
    return;
  }

  return `0x${ replacement }`;
}
