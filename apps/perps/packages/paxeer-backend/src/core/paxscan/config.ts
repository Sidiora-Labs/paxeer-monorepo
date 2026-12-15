const BASE_URL_ENV = "NEXT_PUBLIC_PAXSCAN_BASE_URL";

function parseBaseUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${BASE_URL_ENV} is not a valid URL`);
  }
  if (!/^https?:\/\/[^/\\]/i.test(raw)) {
    throw new Error(`${BASE_URL_ENV} must use http or https`);
  }
  if (
    url.username ||
    url.password ||
    /[?#]/.test(raw)
  ) {
    throw new Error(`${BASE_URL_ENV} must not include credentials, query or fragment`);
  }
  return url.href.replace(/\/+$/, "");
}

export const PAXSCAN_API_URL = process.env.NEXT_PUBLIC_PAXSCAN_API_URL ?? "";
export const PAXSCAN_WS_URL = process.env.NEXT_PUBLIC_PAXSCAN_WS_URL ?? "";
export const PAXSCAN_BASE_URL = parseBaseUrl(
  process.env.NEXT_PUBLIC_PAXSCAN_BASE_URL,
);

if (process.env.NODE_ENV !== "production") {
  if (!PAXSCAN_API_URL)
    console.warn("[paxscan] NEXT_PUBLIC_PAXSCAN_API_URL is empty");
  if (!PAXSCAN_WS_URL)
    console.warn("[paxscan] NEXT_PUBLIC_PAXSCAN_WS_URL is empty");
}
