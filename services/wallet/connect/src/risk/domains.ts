import phishingList from './phishing-list.json' with { type: 'json' };

const blockedDomains = new Set(phishingList.domains);

export function originHostname(origin: string): string {
  const url = new URL(origin);
  if (!['https:', 'http:'].includes(url.protocol) || !url.hostname) {
    throw new Error('Invalid dApp origin.');
  }
  return url.hostname.toLowerCase().replace(/\.+$/, '');
}

export function isBlocklisted(origin: string): boolean {
  let hostname = originHostname(origin);
  while (hostname) {
    if (blockedDomains.has(hostname)) return true;
    const dot = hostname.indexOf('.');
    if (dot === -1) break;
    hostname = hostname.slice(dot + 1);
  }
  return false;
}
