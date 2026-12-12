// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({ init: vi.fn(), captureException: vi.fn() }));
vi.mock('@sentry/nextjs', () => sdk);

it('reports an exception thrown during startup while the DSN client is loading', async () => {
  vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', 'https://example.invalid/1');
  try {
    await import('../../instrumentation-client');
    const failure = new Error('startup failure');
    const suppress = (event: ErrorEvent) => event.preventDefault();
    window.addEventListener('error', suppress, { once: true });
    window.addEventListener('startup-test', () => { throw failure; }, { once: true });
    window.dispatchEvent(new Event('startup-test'));
    await vi.waitFor(() => expect(sdk.captureException).toHaveBeenCalledWith(failure));
    expect(sdk.init).toHaveBeenCalledOnce();
    expect(sdk.captureException).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllEnvs();
  }
});
