import { pathToFileURL } from 'node:url';
import { createLocalApi, type LocalApiOptions } from './local-api.js';

export { BrowserSession } from './session.js';
export { createLocalApi } from './local-api.js';
export type { LocalApiOptions } from './local-api.js';

export function createBrowserAgent(options: LocalApiOptions) { return createLocalApi(options).server; }

function main() {
  const api = createLocalApi({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    agentToken: process.env.AGENT_TOKEN ?? '',
  });
  const server = api.server;
  const port = Number(process.env.PORT ?? 3103);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid service port.');
  }
  process.once('SIGINT', () => { void api.shutdown(); });
  process.once('SIGTERM', () => { void api.shutdown(); });
  server.once('error', () => {
    process.stderr.write('Browser session service failed to start.\n');
    process.exitCode = 1;
  });
  server.listen(port, process.env.HOST ?? '::');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch {
    process.stderr.write('Browser session service failed to start.\n');
    process.exitCode = 1;
  }
}
