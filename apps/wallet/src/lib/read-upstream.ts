export const READ_UPSTREAM_BASE = (
  process.env.BLOCKSCOUT_UPSTREAM_BASE || 'https://api.paxscan.io'
).replace(/\/+$/, '');

export const READ_UPSTREAM_HEALTH_PATH = '/api/health/liveness';
