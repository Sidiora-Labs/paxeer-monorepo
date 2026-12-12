/**
 * One bounded, process-local cache per anonymous resource. Only share the
 * validated value, never a QueryClient, request context or caller's headers.
 */
export function sharedPublicRead<T>() {
  const entries = new Map<string, { result: Promise<T>; expires: number }>();
  return (key: string, load: () => Promise<T>): Promise<T> => {
    const cached = entries.get(key);
    if (cached && cached.expires > Date.now()) return cached.result;

    const entry = { result: load(), expires: Infinity };
    if (entries.size >= 128) entries.delete(entries.keys().next().value!);
    entries.set(key, entry);
    entry.result.then(
      () => { entry.expires = Date.now() + 2_000; },
      () => { if (entries.get(key) === entry) entries.delete(key); },
    );
    return entry.result;
  };
}
