import { pathToFileURL } from 'node:url';
import { readConfig } from './config.js';
import { createConnectService } from './server.js';
import { createWalletConnectAdapter } from './walletconnect/index.js';
import { createRiskAssessor } from './risk/index.js';

export { createConnectService, type ConnectServiceOptions } from './server.js';

async function main() {
  const config = readConfig();
  const { app } = createConnectService({ config,
    walletconnect: createWalletConnectAdapter(config), risk: createRiskAssessor(config) });
  process.once('SIGINT', () => void app.close());
  process.once('SIGTERM', () => void app.close());
  await app.listen({ host: '127.0.0.1', port: config.port });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    process.stderr.write('Connection service failed to start.\n');
    process.exitCode = 1;
  });
}
