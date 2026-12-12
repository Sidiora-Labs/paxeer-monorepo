// A deployment without a DSN should not load or initialize browser telemetry.
type Capture = typeof import('@sentry/nextjs').captureRouterTransitionStart;
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
const capture = dsn ? import('@sentry/nextjs').then(Sentry => {
  Sentry.init({
    dsn,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENV ?? process.env.NODE_ENV,
    release: process.env.NEXT_PUBLIC_SENTRY_RELEASE,
    tracesSampleRate: Number(process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE ?? 0.1),
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: Number(process.env.NEXT_PUBLIC_SENTRY_REPLAY_ERROR_SAMPLE_RATE ?? 0),
    debug: false,
  });
  return Sentry.captureRouterTransitionStart;
}) : null;

export function onRouterTransitionStart(...args: Parameters<Capture>) {
  void capture?.then(start => start(...args));
}
