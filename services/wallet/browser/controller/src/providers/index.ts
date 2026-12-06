export interface Viewport {
  width: number;
  height: number;
  dpr: number;
}

/** Only page configuration crosses into a session machine, never wallet credentials. */
export interface SessionMachineInput {
  session_id: string;
  url: string;
  viewport: Viewport;
  touch: boolean;
  region?: string;
}

export interface SessionMachine {
  id: string;
  session_id: string;
  region: string;
  api_url: string;
  stream_url: string;
}

/** Destroy removes the machine and its profile; stop alone does not end a session. */
export interface SessionMachineProvider {
  readonly available: boolean;
  create(input: SessionMachineInput): Promise<SessionMachine>;
  start(machine: SessionMachine): Promise<void>;
  stop(machine: SessionMachine): Promise<void>;
  destroy(machine: SessionMachine): Promise<void>;
  initialize?(): Promise<void>;
  close?(): Promise<void>;
}

/** Machine-local operations have no authorization header or wallet identity. */
export async function startAgent(machine: SessionMachine, input: SessionMachineInput, request = fetch) {
  const { url, viewport, touch } = input;
  const response = await request(new URL('/start', machine.api_url), {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url, viewport, touch }), redirect: 'error', signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string; reason?: string };
    if (response.status === 422 && body.error === 'address_refused' &&
      ['not_https', 'private_address', 'unresolvable'].includes(body.reason ?? '')) {
      throw Object.assign(new Error('Page address refused.'), { statusCode: 422, code: body.error, reason: body.reason });
    }
    throw new BrowserUnavailableError();
  }
  await response.body?.cancel();
}

export class BrowserUnavailableError extends Error {
  readonly code = 'browser_unavailable';
  readonly statusCode = 503;

  constructor() {
    super('Browser sessions are unavailable.');
    this.name = 'BrowserUnavailableError';
  }
}

export function createUnavailableSessionMachineProvider(): SessionMachineProvider {
  const unavailable = async (): Promise<never> => {
    throw new BrowserUnavailableError();
  };
  return {
    available: false,
    create: unavailable,
    start: unavailable,
    stop: unavailable,
    destroy: unavailable,
  };
}
