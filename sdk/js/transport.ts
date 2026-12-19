export interface Options {
  pathPrefix: string;
  signal?: AbortSignal;
}

type QueryValue = string | number | boolean;
type Input = Record<string, QueryValue | Record<string, QueryValue>>;

export function query(template: string) {
  return async (request: Input, { pathPrefix, signal }: Options): Promise<unknown> => {
    const used = new Set<string>();
    const path = template.replace(/\{(\w+)\}/g, (_, key) => {
      const value = request[key];
      if (value == null || typeof value === "object" || ["", ".", ".."].includes(String(value))) {
        throw new TypeError("Invalid path parameter " + key);
      }
      used.add(key);
      return encodeURIComponent(String(value));
    });
    const url = new URL(pathPrefix.replace(/\/+$/, "") + path);
    for (const [key, value] of Object.entries(request)) {
      if (used.has(key) || value == null) continue;
      if (typeof value === "object") {
        for (const [field, item] of Object.entries(value)) {
          url.searchParams.set(key + "." + field, String(item));
        }
      } else {
        url.searchParams.set(key, String(value));
      }
    }
    const response = await fetch(url.href, { method: "GET", signal });
    if (!response.ok) throw new Error("REST HTTP " + response.status);
    return response.json();
  };
}
