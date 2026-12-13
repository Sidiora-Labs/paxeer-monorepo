import { routes } from './navigation';

const boundaries = [
  'global', 'page', 'top-bar', 'ticker', 'sidebar', 'bottom-bar', 'more', 'footer',
  'widget', 'market-widget', 'global-search', 'platform-metrics', 'error', 'unhandledrejection',
] as const;

export interface CrashReport {
  route: string;
  commit: string;
  name: string;
  message: string;
  frames: string[];
  width: number;
  signedIn: boolean;
  boundary: string;
}

export function validCommit(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
}

// Never include dynamic segments (including wallet, card and referral IDs).
function routeName(path: string) {
  const pathname = path.split(/[?#]/, 1)[0];
  return routes.find(({ pathname: base }) =>
    base === pathname || (base !== '/' && pathname.startsWith(base + '/'))
  )?.pathname ?? '/unknown';
}

function cleanText(text: string) {
  return text.slice(0, 1024)
    .replace(/[\r\n\t]/g, ' ')
    .replace(/(?:https?:\/\/|[?#]|\b(?:bearer|authorization|cookie|(?:access[-_]?)?token|secret|password|signature|session|api[-_]?key|jwt)\b|\S+=).*/i, '[redacted]')
    .replace(/\S*@\S*|0x[a-f0-9]{8,}|[\w-]{24,}|[\w-]+\.[\w-]+\.[\w-]+/gi, '[redacted]')
    .slice(0, 240);
}

// Keep chunk names and line/column numbers, discard origins, parameters and arguments.
function frameLocation(frame: string) {
  const file = frame.split(/[?#]/, 1)[0].match(/(?:^|\/)([\w.-]{1,100}\.m?js(?::\d{1,8}){0,2})\)?$/);
  return file && !/0x[\da-f]{8}|[\da-f]{32}/i.test(file[1]) ? file[1] : '[unknown]';
}

// Apply the same projection before transmission and again at the untrusted HTTP boundary.
export function safeReport(input: CrashReport): CrashReport {
  return {
    route: routeName(input.route),
    commit: validCommit(input.commit) ? input.commit : 'unknown',
    name: /^[A-Za-z]{1,32}Error$/.test(input.name) ? input.name : 'Error',
    message: cleanText(input.message),
    frames: input.frames.slice(0, 4).map(frameLocation),
    width: Math.max(0, Math.min(65535, Math.round(input.width))),
    signedIn: input.signedIn,
    boundary: boundaries.find(name => name === input.boundary) ?? 'widget',
  };
}
