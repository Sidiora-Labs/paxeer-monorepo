export interface BrowserConfig {
  port: number;
  publicUrl: string;
  connectUrl: string;
  internalToken?: string;
  maxSessions: number;
  warmPool: number;
  flyToken?: string;
  flyApp?: string;
  flyImage?: string;
  regions: string[];
  allowedOrigins: string[];
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): BrowserConfig {
  function integer(name: string, fallback: number, min: number, max: number) {
    const value = Number(env[name] ?? fallback);
    if (!Number.isInteger(value) || value < min || value > max) throw new Error(`Invalid ${name}.`);
    return value;
  }
  const regions = (env.BROWSER_REGIONS ?? env.FLY_REGION ?? 'iad').split(',').map(value => value.trim()).filter(Boolean);
  if (!regions.length || regions.some(region => !/^[a-z]{3}$/.test(region))) throw new Error('Invalid browser regions.');
  if (env.FLY_REGION && regions.includes(env.FLY_REGION)) {
    regions.splice(regions.indexOf(env.FLY_REGION), 1);
    regions.unshift(env.FLY_REGION);
  }
  const publicUrl = env.BROWSER_PUBLIC_URL ?? 'https://browse.paxportwallet.com';
  const connectUrl = env.CONNECT_URL ?? 'https://link.paxportwallet.com';
  for (const value of [publicUrl, connectUrl]) {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.origin !== value) {
      throw new Error('Invalid service origin.');
    }
    if (url.protocol !== 'https:' && !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)) {
      throw new Error('Service origins require HTTPS.');
    }
  }
  return {
    port: integer('PORT', 3102, 1, 65535), publicUrl, connectUrl,
    internalToken: env.CONNECT_INTERNAL_TOKEN,
    maxSessions: integer('BROWSER_MAX_SESSIONS', 20, 1, 10000),
    warmPool: integer('BROWSER_WARM_POOL', 0, 0, 10000),
    flyToken: env.FLY_API_TOKEN, flyApp: env.BROWSER_FLY_APP ?? env.FLY_APP_NAME, flyImage: env.BROWSER_AGENT_IMAGE,
    regions, allowedOrigins: ['https://paxportwallet.com', 'https://evoswap.app'],
  };
}
