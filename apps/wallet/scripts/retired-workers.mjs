export function retiredWorkerDestination(env = process.env) {
  const redirect = env.NEXT_PUBLIC_AUTH_REDIRECT_URL?.trim();
  if (redirect) {
    const url = new URL(redirect);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw new TypeError('The wallet redirect address is invalid');
    }
    return new URL('/wallet/retire-worker.js', url.origin).href;
  }
  const serverPort = env.PORT ?? '3000';
  if (!/^\d+$/.test(serverPort) || Number(serverPort) < 1 || Number(serverPort) > 65535) {
    throw new TypeError('The wallet server port is invalid');
  }
  return `http://127.0.0.1:${serverPort}/wallet/retire-worker.js`;
}

export const retiredWorkerRewrites = [
  {
    source: '/progressier.js',
    destination: retiredWorkerDestination(),
    basePath: false,
  },
];
