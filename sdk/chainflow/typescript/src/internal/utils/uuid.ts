export function uuid4(): string {
  return globalThis.crypto.randomUUID();
}
