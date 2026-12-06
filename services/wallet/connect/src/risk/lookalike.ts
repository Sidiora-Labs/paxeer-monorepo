import { domainToUnicode } from 'node:url';
import { originHostname } from './domains.js';

export const KNOWN_DAPP_ORIGINS = [
  'https://evoswap.app',
  'https://paxportwallet.com',
  'https://app.hyperpax.xyz',
  'https://colosseum.hyperpaxeer.com',
  'https://www.kindlelaunch.com',
  'https://app.uniswap.org',
  'https://app.aave.com',
  'https://opensea.io',
] as const;

const HOMOGLYPHS: Record<string, string> = {
  '\u0430': 'a', '\u03b1': 'a', '\u0432': 'b', '\u0441': 'c', '\u03f2': 'c',
  '\u0435': 'e', '\u03b5': 'e', '\u04bb': 'h', '\u0456': 'i', '\u03b9': 'i',
  '\u0458': 'j', '\u043a': 'k', '\u03ba': 'k', '\u04cf': 'l', '\u043c': 'm',
  '\u043d': 'h', '\u043e': 'o', '\u03bf': 'o', '\u0440': 'p', '\u03c1': 'p',
  '\u0455': 's', '\u0442': 't', '\u03c4': 't', '\u0445': 'x', '\u03c7': 'x',
  '\u0443': 'y', '\u03c5': 'y', '\u0457': 'i', '0': 'o', '1': 'l', '5': 's',
};

function skeleton(hostname: string): string {
  return Array.from(domainToUnicode(hostname).toLowerCase().normalize('NFKD'))
    .map(character => HOMOGLYPHS[character] ?? character).join('')
    .replace(/\p{M}/gu, '').replaceAll('rn', 'm').replaceAll('vv', 'w');
}

function distance(left: string, right: string): number {
  let row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 0; i < left.length; i++) {
    const next = [i + 1];
    for (let j = 0; j < right.length; j++) {
      next.push(Math.min(next[j]! + 1, row[j + 1]! + 1, row[j]! + (left[i] === right[j] ? 0 : 1)));
    }
    row = next;
  }
  return row[right.length]!;
}

export function lookalikeOf(origin: string, knownOrigins: readonly string[] = KNOWN_DAPP_ORIGINS): string | undefined {
  const hostname = originHostname(origin);
  const known = knownOrigins.map(url => ({ url, hostname: originHostname(url) }));
  if (known.some(site => site.hostname === hostname)) return undefined;
  const candidate = skeleton(hostname.replace(/^www\./, ''));
  for (const site of known) {
    const target = skeleton(site.hostname.replace(/^www\./, ''));
    const candidateDomain = candidate.split('.').slice(-2).join('.');
    const targetDomain = target.split('.').slice(-2).join('.');
    const brand = targetDomain.split('.')[0]!;
    const candidateBrand = candidateDomain.split('.')[0]!;
    const limit = target.length >= 10 ? 2 : 1;
    if (candidate === target || candidate.startsWith(`${target}.`) || candidate.includes(`.${target}.`) ||
      (candidateDomain !== targetDomain && brand.length >= 5 && distance(candidateBrand, brand) <= 1) ||
      (Math.abs(candidate.length - target.length) <= limit && distance(candidate, target) <= limit)) {
      return site.url;
    }
  }
  return undefined;
}
