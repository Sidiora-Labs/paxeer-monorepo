import {
  mkdir,
  readFile,
  readdir,
  writeFile,
  rm,
  symlink,
  lstat,
} from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { rollup } from 'rollup';
import { dts } from 'rollup-plugin-dts';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = join(root, 'dist');
const agent = resolve(root, '../../services/agent/sdk/typescript');

async function* files(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else yield path;
  }
}

if (process.argv.includes('--rewrite')) {
  for await (const path of files(dist)) {
    if (!/\.(?:js|ts)$/.test(path)) continue;
    const target = relative(
      dirname(path),
      join(dist, 'vendor/agent-sdk.js'),
    ).replaceAll('\\', '/');
    const specifier = target.startsWith('.') ? target : `./${target}`;
    const source = await readFile(path, 'utf8');
    await writeFile(
      path,
      source.replaceAll('@sidioralabs/layerx-sdk/browser', specifier),
    );
  }
} else {
  const names = new Set();
  const runtimeNames = new Set();
  for await (const path of files(join(root, 'src'))) {
    if (!path.endsWith('.ts') || path.endsWith('.test.ts')) continue;
    const source = ts.createSourceFile(
      path,
      await readFile(path, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    for (const statement of source.statements) {
      if (
        (!ts.isImportDeclaration(statement) &&
          !ts.isExportDeclaration(statement)) ||
        statement.moduleSpecifier?.text !== '@sidioralabs/layerx-sdk/browser'
      )
        continue;
      const bindings = ts.isImportDeclaration(statement)
        ? statement.importClause?.namedBindings
        : statement.exportClause;
      if (!bindings || !('elements' in bindings))
        throw new Error('Named agent SDK imports required');
      for (const element of bindings.elements) {
        const name = (element.propertyName ?? element.name).text;
        names.add(name);
        const typeOnly = ts.isImportDeclaration(statement)
          ? statement.importClause.isTypeOnly
          : statement.isTypeOnly;
        if (!typeOnly && !element.isTypeOnly) runtimeNames.add(name);
      }
    }
  }
  await rm(dist, { recursive: true, force: true });
  await mkdir(join(dist, 'vendor'), { recursive: true });
  const entry = join(dist, 'vendor/agent-entry.ts');
  const browser = relative(
    dirname(entry),
    join(agent, 'dist/src/browser.js'),
  ).replaceAll('\\', '/');
  await writeFile(
    entry,
    `export { ${[...names].sort().join(', ')} } from '${browser}';\n`,
  );
  await build({
    stdin: {
      contents: `export { ${[...runtimeNames].sort().join(', ')} } from '${browser}';`,
      resolveDir: dirname(entry),
      loader: 'ts',
    },
    outfile: join(dist, 'vendor/agent-sdk.js'),
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    sourcemap: false,
    minify: true,
    pure: ['Object.freeze'],
    legalComments: 'eof',
  });
  const javascript = await rollup({
    input: join(dist, 'vendor/agent-sdk.js'),
    treeshake: {
      propertyReadSideEffects: false,
      manualPureFunctions: ['Object.freeze', 'JSON.parse'],
    },
  });
  await javascript.write({
    file: join(dist, 'vendor/agent-sdk.js'),
    format: 'es',
  });
  await javascript.close();
  const declarations = await rollup({ input: entry, plugins: [dts()] });
  await declarations.write({
    file: join(dist, 'vendor/agent-sdk.d.ts'),
    format: 'es',
  });
  await declarations.close();
  await rm(entry);

  // Source consumers use the original SDK; distributed imports use the bundled copy.
  const link = join(root, 'node_modules/@sidioralabs/layerx-sdk');
  await mkdir(dirname(link), { recursive: true });
  const existing = await lstat(link).catch(() => null);
  if (existing?.isSymbolicLink()) await rm(link);
  else if (existing) throw new Error('Agent SDK build link is occupied');
  await symlink(relative(dirname(link), agent), link, 'dir');

  // Provider contract tests import the gateway schema and its Zod dependency.
  const schemaDependency = resolve(
    root,
    '../../services/wallet/gateway/node_modules/zod',
  );
  const installed = await lstat(schemaDependency).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (!installed) {
    await mkdir(dirname(schemaDependency), { recursive: true });
    await symlink(
      relative(dirname(schemaDependency), join(root, 'node_modules/zod')),
      schemaDependency,
      'dir',
    );
  }
}
