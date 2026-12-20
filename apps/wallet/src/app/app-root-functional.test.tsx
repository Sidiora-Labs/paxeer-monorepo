import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { chromium, expect as browserExpect } from '@playwright/test';
import ts from 'typescript';
import { build, type Rollup } from 'vite';
import { expect, test } from 'vitest';
import { en } from '@/lib/locale/messages';
import { PRECACHE_URLS } from '@/pwa/caching';
import { serializeManifest } from '@/pwa/manifest';
import { interfaceBootstrapScript } from '@/theme/interface';

const appDir = process.cwd();

function appSource(file: string): ts.SourceFile {
  return ts.createSourceFile(
    file,
    readFileSync(path.join(appDir, 'src/app', file), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
}

function elements(source: ts.Node, name: string): Array<ts.JsxElement | ts.JsxSelfClosingElement> {
  const found: Array<ts.JsxElement | ts.JsxSelfClosingElement> = [];
  function visit(node: ts.Node) {
    if (
      (ts.isJsxElement(node) && node.openingElement.tagName.getText() === name) ||
      (ts.isJsxSelfClosingElement(node) && node.tagName.getText() === name)
    ) {
      found.push(node);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return found;
}

function root_layout_owns_one_pwa_boundary_for_every_route() {
  const layout = appSource('layout.tsx');
  const page = appSource('page.tsx');
  const providers = elements(layout, 'PWAProvider');
  expect(providers).toHaveLength(1);
  const provider = providers[0]!;
  expect(elements(elements(layout, 'LocaleProvider')[0]!, 'PWAProvider')).toHaveLength(1);
  for (const name of [
    'InstallBanner',
    'NotificationPrompt',
    'UpdateBanner',
    'OfflineIndicator',
    'Toaster',
  ]) {
    expect(elements(layout, name)).toHaveLength(1);
    expect(elements(provider, name)).toHaveLength(1);
    expect(elements(page, name)).toHaveLength(0);
    expect(elements(elements(provider, 'ErrorBoundary')[0]!, name)).toHaveLength(0);
  }
  expect(elements(page, 'PWAProvider')).toHaveLength(0);
  expect(elements(page, 'LocaleProvider')).toHaveLength(0);
  expect(elements(page, 'ApprovedWalletProvider')).toHaveLength(1);
  expect(elements(page, 'ShellWidget')).toHaveLength(1);
  expect(provider.getText()).toContain('{children}');
}

function rootBodyModule(): string {
  const source = appSource('layout.tsx');
  const body = elements(source, 'body')[0];
  if (!body || !ts.isJsxElement(body)) throw new Error('The wallet layout needs a body');
  const names = new Set<string>();
  function visit(node: ts.Node) {
    if (ts.isIdentifier(node)) names.add(node.text);
    ts.forEachChild(node, visit);
  }
  visit(body);
  const printer = ts.createPrinter();
  const imports = source.statements.flatMap((statement) => {
    if (!ts.isImportDeclaration(statement)) return [];
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) return [];
    const used = bindings.elements.filter((element) => names.has(element.name.text));
    if (!used.length) return [];
    const declaration = ts.factory.updateImportDeclaration(
      statement,
      statement.modifiers,
      ts.factory.createImportClause(false, undefined, ts.factory.createNamedImports(used)),
      statement.moduleSpecifier,
      statement.attributes
    );
    return printer.printNode(ts.EmitHint.Unspecified, declaration, source);
  });
  return `${imports.join('\n')}
    export function WalletBody({ children }) {
      return <>${body.children.map((child) => child.getText(source)).join('\n')}</>;
    }`;
}

function outputOf(result: Awaited<ReturnType<typeof build>>): Rollup.RollupOutput {
  if ('on' in result) throw new Error('The browser bundle must finish before rendering');
  const output = Array.isArray(result) ? result[0] : result;
  if (!output) throw new Error('The browser bundle is empty');
  return output;
}

async function surface_page_offers_waiting_updates_and_tracks_connectivity() {
  const entry = 'wallet-root-case';
  const alias = {
    '@': path.join(appDir, 'src'),
    '@sidioralabs/paxeer-wallet': path.resolve(appDir, '../../sdk/wallet/src/index.ts'),
    '@sidioralabs/paxeer-wallet-vault': path.resolve(appDir, '../../sdk/wallet-vault/src'),
    '@sidioralabs/paxeer-wallet-core': path.resolve(appDir, '../../sdk/wallet-core/src'),
    '@sidioralabs/layerx-sdk/browser': path.resolve(
      appDir,
      '../../services/agent/sdk/typescript/src/browser.ts'
    ),
    '@sidioralabs/layerx-sdk': path.resolve(
      appDir,
      '../../services/agent/sdk/typescript/src/browser.ts'
    ),
  };
  const result = outputOf(
    await build({
      configFile: false,
      root: appDir,
      publicDir: false,
      logLevel: 'error',
      resolve: {
        alias,
        dedupe: ['react', 'react-dom'],
      },
      define: {
        'process.env.NODE_ENV': JSON.stringify('production'),
        'process.env': JSON.stringify({ NODE_ENV: 'production' }),
      },
      esbuild: { jsx: 'automatic', jsxDev: false },
      plugins: [
        {
          name: 'wallet-root-render',
          resolveId(id) {
            if (id === entry) return `\0${entry}.tsx`;
          },
          load(id) {
            if (id !== `\0${entry}.tsx`) return;
            const source = `${rootBodyModule()}
              import { createRoot } from 'react-dom/client';
              import { SurfacePage } from '@/surfaces/SurfacePage';
              createRoot(document.getElementById('root')).render(
                <WalletBody><SurfacePage surface="bridge" /></WalletBody>
              );`;
            return ts.transpileModule(source, {
              compilerOptions: {
                jsx: ts.JsxEmit.ReactJSX,
                target: ts.ScriptTarget.ES2022,
                module: ts.ModuleKind.ESNext,
              },
            }).outputText;
          },
        },
      ],
      build: {
        write: false,
        minify: false,
        rollupOptions: { input: entry, output: { inlineDynamicImports: true } },
      },
    })
  );
  const assets = new Map(
    result.output.map((asset) => [
      `/${asset.fileName}`,
      asset.type === 'chunk' ? asset.code : asset.source,
    ])
  );
  const script = result.output.find((asset) => asset.type === 'chunk' && asset.isEntry);
  if (!script) throw new Error('The wallet render has no entry');
  async function worker(version: string): Promise<string> {
    const result = outputOf(
      await build({
        configFile: false,
        root: appDir,
        publicDir: false,
        logLevel: 'error',
        resolve: { alias },
        define: {
          'process.env.NODE_ENV': JSON.stringify('production'),
          'process.env': JSON.stringify({ NODE_ENV: 'production' }),
          __PAXEER_SW__: JSON.stringify({ version, networkOnly: [], precache: PRECACHE_URLS }),
        },
        build: {
          write: false,
          lib: {
            entry: path.join(appDir, 'src/pwa/sw.ts'),
            formats: ['iife'],
            name: 'walletServiceWorker',
          },
        },
      })
    );
    const chunk = result.output.find((asset) => asset.type === 'chunk');
    if (!chunk || chunk.type !== 'chunk') throw new Error('The wallet worker is empty');
    return chunk.code;
  }
  let workerSource = await worker('initial');
  const updatedWorker = await worker('updated');
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    response.setHeader('Cache-Control', 'no-store');
    if (url.pathname === '/wallet/sw.js') {
      response.setHeader('Content-Type', 'application/javascript');
      response.end(workerSource);
    } else if (assets.has(url.pathname)) {
      response.setHeader('Content-Type', 'application/javascript');
      response.end(assets.get(url.pathname));
    } else if (url.pathname === '/wallet/manifest.json') {
      response.setHeader('Content-Type', 'application/manifest+json');
      response.end(serializeManifest());
    } else if (url.pathname.startsWith('/wallet/icons/')) {
      response.setHeader('Content-Type', 'image/png');
      response.end(
        readFileSync(path.join(appDir, 'public', url.pathname.slice('/wallet/'.length)))
      );
    } else if (url.pathname.startsWith('/wallet/api/')) {
      response.writeHead(503).end();
    } else {
      response.setHeader('Content-Type', 'text/html');
      response.end(`<!doctype html><html lang="en"><head>
        <script>${interfaceBootstrapScript()}</script></head><body>
        <div id="root"></div><script type="module" src="/${script.fileName}"></script>
        </body></html>`);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The wallet server has no port');
  const origin = `http://localhost:${address.port}`;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto(`${origin}/wallet/surfaces/bridge/`);
    await browserExpect(page.getByRole('heading', { name: 'Bridge', exact: true })).toBeVisible();
    await page.waitForFunction(async () =>
      Boolean((await navigator.serviceWorker.getRegistration('/wallet/'))?.active)
    );
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    await page.reload();
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    const restart = page.getByRole('button', { name: 'Restart', exact: true });
    const update = page.getByRole('status').filter({ has: restart });
    await browserExpect(update).toHaveCount(0);

    workerSource = updatedWorker;
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      await registration.update();
    });
    await page.waitForFunction(async () => (await navigator.serviceWorker.ready).waiting !== null);
    await browserExpect(update).toHaveCount(1);
    await browserExpect(update).toHaveText('Update readyRestart');
    await browserExpect(update).toBeVisible();
    await browserExpect(restart).toBeVisible();
    await browserExpect(page.locator('[data-ui="toaster"]')).toHaveCount(1);

    await context.setOffline(true);
    await browserExpect(page.locator('[data-footer-network="offline"]')).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => document.documentElement.setAttribute('data-interface', 'phone'));
    await browserExpect(page.locator('[data-ui="offline-pill"]')).toHaveText(
      en.onboarding.noConnection
    );
    await context.setOffline(false);
    await browserExpect(page.locator('[data-ui="offline-pill"]')).toHaveCount(0);
    await Promise.all([
      page.waitForEvent('load'),
      restart.click(),
    ]);
    await browserExpect(page.getByRole('heading', { name: 'Bridge', exact: true })).toBeVisible();
    await browserExpect(update).toHaveCount(0);
    expect(
      await page.evaluate(async () => (await navigator.serviceWorker.ready).waiting === null)
    ).toBe(true);
    await context.close();
  } finally {
    await browser?.close();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
}

test(
  root_layout_owns_one_pwa_boundary_for_every_route.name,
  root_layout_owns_one_pwa_boundary_for_every_route
);
test(
  surface_page_offers_waiting_updates_and_tracks_connectivity.name,
  surface_page_offers_waiting_updates_and_tracks_connectivity,
  180_000
);
