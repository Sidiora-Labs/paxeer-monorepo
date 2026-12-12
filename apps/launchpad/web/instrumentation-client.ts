// Keep early exceptions until Sentry installs its own global handlers. A page
// without a DSN installs no listeners and never requests the browser SDK.
type Sentry = typeof import('@sentry/nextjs');
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
let capture: Promise<Sentry['captureRouterTransitionStart']> | undefined;

if (dsn && typeof window !== 'undefined') {
  const pending: unknown[] = [];
  const remember = (error: unknown) => {
    if (pending.length < 20) pending.push(error);
    start();
  };
  const onError = (event: ErrorEvent) => remember(event.error ?? new Error(event.message));
  const onRejection = (event: PromiseRejectionEvent) => remember(event.reason);

  function start() {
    capture ??= import('@sentry/nextjs').then(Sentry => {
      Sentry.init({
        dsn,
        environment: process.env.NEXT_PUBLIC_SENTRY_ENV ?? process.env.NODE_ENV,
        release: process.env.NEXT_PUBLIC_SENTRY_RELEASE,
        tracesSampleRate: Number(process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE ?? 0.1),
        replaysSessionSampleRate: 0,
        replaysOnErrorSampleRate: Number(process.env.NEXT_PUBLIC_SENTRY_REPLAY_ERROR_SAMPLE_RATE ?? 0),
        debug: false,
      });
      for (const error of pending) Sentry.captureException(error);
      return Sentry.captureRouterTransitionStart;
    }).catch(() => () => {}).finally(() => {
      pending.length = 0;
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    });
  }
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  const schedule = () => {
    if ('requestIdleCallback' in window) window.requestIdleCallback(start);
    else setTimeout(start, 0);
  };
  if (document.readyState === 'complete') schedule();
  else window.addEventListener('load', schedule, { once: true });
}

export function onRouterTransitionStart(...args: Parameters<Sentry['captureRouterTransitionStart']>) {
  void capture?.then(start => start(...args));
}
