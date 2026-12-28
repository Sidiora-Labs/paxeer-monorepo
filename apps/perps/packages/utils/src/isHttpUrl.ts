export function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string" || !/^https?:\/\/[^/\s?#]/i.test(value))
    return false;
  try {
    return Boolean(new URL(value).hostname);
  } catch {
    return false;
  }
}
