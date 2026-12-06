import { pathToFileURL } from 'node:url';
import { createBrowserController } from './server.js';
import { readConfig } from './config.js';
export { createBrowserController } from './server.js';

async function main() {
  const config = readConfig();
  const { app } = createBrowserController({ config });
  process.once('SIGINT', () => void app.close());
  process.once('SIGTERM', () => void app.close());
  await app.listen({ host: '0.0.0.0', port: config.port });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    process.stderr.write('Browser controller failed to start.\n');
    process.exitCode = 1;
  });
}
