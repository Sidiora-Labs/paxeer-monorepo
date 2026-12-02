import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { runPwaBuild } from './build-pwa.mjs';

export async function compiledOfflineAssets(distDir) {
  async function visit(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    const files = await Promise.all(
      entries.map(async (entry) => {
        const file = path.join(directory, entry.name);
        return entry.isDirectory() ? visit(file) : [file];
      })
    );
    return files.flat();
  }
  const files = await visit(path.join(distDir, 'static'));
  const assets = files
    .filter(
      (file) =>
        /\.(?:js|css|woff2?|ttf|otf)$/.test(file) &&
        !path.relative(distDir, file).split(path.sep).join('/').startsWith('static/chunks/app/api/')
    )
    .map((file) => `/wallet/_next/${path.relative(distDir, file).split(path.sep).join('/')}`)
    .sort();
  if (
    !assets.some((file) => file.endsWith('.js')) ||
    !assets.some((file) => file.endsWith('.css'))
  ) {
    throw new Error('Offline precaching requires the compiled application scripts and styles');
  }
  return assets;
}

export async function finalizeOfflinePrecache({ projectDir, distDir }) {
  await runPwaBuild(projectDir, await compiledOfflineAssets(distDir));
}
