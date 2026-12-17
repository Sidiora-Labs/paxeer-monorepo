/** Reserved product names must never imply that a wallet represents the platform. */
export function publicName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  return name && !/^@?incipio$/i.test(name.normalize('NFKC')) ? name : null;
}
