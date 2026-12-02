import path from 'node:path';
import { fileURLToPath } from 'node:url';

export async function runPwaBuild(appDir, precacheAssets = []) {
  const { createServer } = await import('vite');

  const loader = await createServer({
    configFile: false,
    root: appDir,
    publicDir: false,
    logLevel: 'error',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: { '@': path.join(appDir, 'src') } },
  });

  try {
    const { buildPwa } = await loader.ssrLoadModule('/src/pwa/build.ts');
    const result = await buildPwa({
      appDir,
      outDir: path.join(appDir, 'public'),
      env: process.env,
      precacheAssets,
    });
    console.log(
      `build-pwa: worker ${path.relative(appDir, result.workerPath)} version ${result.version}, ` +
        `manifest ${path.relative(appDir, result.manifestPath)}, ` +
        `${result.precache.length} precached, ${result.networkOnly.length} network-only bases`
    );
  } finally {
    await loader.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runPwaBuild(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
}
