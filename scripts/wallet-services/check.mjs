import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repository = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(resolve(repository, 'services/wallet/connect/package.json'));
const ts = require('typescript');

export const servicePaths = [
  'services/wallet/connect',
  'services/wallet/browser/controller',
  'services/wallet/browser/agent',
];

const ignored = new Set(['node_modules', 'dist', '.git', 'coverage', '.cache', 'reports']);
const exactVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*)?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/;
const applicationPath = /(?:^|[/\\@])apps(?:[/\\]|$)/;

async function* files(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (ignored.has(entry.name)) continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else if (entry.isFile()) yield path;
    else if (entry.isSymbolicLink()) throw new Error('Service source must not contain symbolic links.');
  }
}

export function forbiddenImports(source, filename = 'source.ts') {
  const sourcePath = resolve(filename);
  const tree = ts.createSourceFile(sourcePath, source, ts.ScriptTarget.Latest, true);
  // Bind names in their lexical scopes without reading dependencies or libraries.
  const checker = ts.createProgram([sourcePath], { noLib: true, noResolve: true, allowJs: true }, {
    getSourceFile: (path) => path === sourcePath ? tree : undefined,
    getDefaultLibFileName: () => '',
    writeFile: () => {},
    getCurrentDirectory: () => repository,
    getCanonicalFileName: (path) => path,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    fileExists: (path) => path === sourcePath,
    readFile: (path) => path === sourcePath ? source : undefined,
  }).getTypeChecker();
  const imports = [];
  function unwrap(node) {
    while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) ||
        ts.isTypeAssertionExpression(node) || ts.isNonNullExpression(node) ||
        ts.isSatisfiesExpression(node))) node = node.expression;
    return node;
  }
  function concatenate(left, right) {
    return [...new Set(left.flatMap((prefix) => right.map((suffix) => prefix + suffix)))];
  }
  const resolvedPaths = new Map();
  let cycles = 0;
  function pathTexts(expression, resolving = new Set()) {
    const node = unwrap(expression);
    if (!node) return ['\0'];
    if (ts.isStringLiteralLike(node)) return [node.text];
    if (ts.isIdentifier(node)) {
      const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration;
      if (declaration && ts.isVariableDeclaration(declaration) &&
          ts.isIdentifier(declaration.name) && ts.isVariableDeclarationList(declaration.parent) &&
          (declaration.parent.flags & ts.NodeFlags.Const)) {
        if (resolving.has(declaration)) {
          cycles++;
          return ['\0'];
        }
        if (resolvedPaths.has(declaration)) return resolvedPaths.get(declaration);
        const previousCycles = cycles;
        resolving.add(declaration);
        try {
          const paths = pathTexts(declaration.initializer, resolving);
          // Cyclic results depend on the active ancestors and cannot be shared.
          if (cycles === previousCycles) resolvedPaths.set(declaration, paths);
          return paths;
        } finally {
          resolving.delete(declaration);
        }
      }
      return ['\0'];
    }
    if (ts.isConditionalExpression(node)) {
      return [...new Set([...pathTexts(node.whenTrue, resolving), ...pathTexts(node.whenFalse, resolving)])];
    }
    if (ts.isTemplateExpression(node)) {
      return node.templateSpans.reduce((paths, span) =>
        concatenate(paths, pathTexts(span.expression, resolving)).map((path) => path + span.literal.text),
      [node.head.text]);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      return concatenate(pathTexts(node.left, resolving), pathTexts(node.right, resolving));
    }
    // Keep known path fragments without joining across an unknown expression.
    return ['\0'];
  }
  function record(node) {
    for (const path of pathTexts(node)) {
      // Decode path bytes so encoded names and separators receive the same check.
      const decoded = path.replace(/%([0-9a-f]{2})/gi,
        (_, byte) => String.fromCharCode(Number.parseInt(byte, 16)));
      if (decoded.split('\0').some((part) => applicationPath.test(part))) imports.push(path);
    }
  }
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) record(node.moduleSpecifier);
    if (ts.isExternalModuleReference(node)) record(node.expression);
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) record(node.argument.literal);
    if (ts.isCallExpression(node)) {
      const callee = unwrap(node.expression);
      if (callee.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(callee) && callee.text === 'require') ||
          ((ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) &&
            ts.isIdentifier(unwrap(callee.expression)) && unwrap(callee.expression).text === 'require' &&
            (ts.isPropertyAccessExpression(callee) ? callee.name.text === 'resolve' :
              pathTexts(callee.argumentExpression).includes('resolve')))) {
        record(node.arguments[0]);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return imports;
}

export function containsKeyMaterial(source) {
  return /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/.test(source) ||
    /(?:^|[^a-fA-F0-9])(?:0x)?[a-fA-F0-9]{64}(?![a-fA-F0-9])/.test(source) ||
    /["']?(?:private[_-]?key|secret[_-]?key|mnemonic|seed[_-]?phrase|recovery[_-]?phrase)["']?\s*[:=]\s*(?:["'`][^"'`]+["'`]|\[[^\]]+\])/i.test(source) ||
    /(?:^|[\s{,])["']?(?:private[_-]?key|secret[_-]?key|mnemonic|seed[_-]?phrase|recovery[_-]?phrase)["']?\s*[:=]\s*(?!(?:null|undefined)(?=[ \t]*(?:[,;}\]\r\n]|$))|["'`]\s*["'`]|\[\s*\]|\{\s*\})[^\s,}\]]/im.test(source) ||
    /["']kty["']\s*:\s*["'](?:EC|RSA|OKP)["']/.test(source) &&
      /["']d["']\s*:\s*["'][^"']+["']/.test(source) ||
    /["']kty["']\s*:\s*["']oct["']/.test(source) &&
      /["']k["']\s*:\s*["'][^"']+["']/.test(source);
}

export async function checkServices(root = repository) {
  const errors = [];
  for (const service of servicePaths) {
    const directory = resolve(root, service);
    const manifest = JSON.parse(await readFile(resolve(directory, 'package.json'), 'utf8'));
    for (const section of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
      for (const [name, version] of Object.entries(manifest[section] ?? {})) {
        if (typeof version !== 'string' || !exactVersion.test(version)) {
          errors.push(`${service}/package.json: ${section}.${name} must use an exact version`);
        }
      }
    }
    for await (const path of files(directory)) {
      const name = relative(root, path).replaceAll('\\', '/');
      const fixture = /(?:^|\/)(?:__)?fixtures?(?:__)?(?:\/|[.-])|\.fixture\./i.test(name);
      const sourceFile = /\.[cm]?[jt]sx?$/.test(path);
      if (!fixture && !sourceFile) continue;
      const source = await readFile(path, 'utf8');
      if (sourceFile && forbiddenImports(source, path).length > 0) {
        errors.push(`${name}: application imports are forbidden`);
      }
      if (fixture && (containsKeyMaterial(source) || /\.(?:key|p12|pfx)$/i.test(path))) {
        errors.push(`${name}: fixture contains key material`);
      }
    }
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const errors = await checkServices(process.argv[2] ? resolve(process.argv[2]) : repository);
    if (errors.length) {
      process.stderr.write(`${errors.join('\n')}\n`);
      process.exitCode = 1;
    } else {
      process.stdout.write('Wallet service checks passed.\n');
    }
  } catch {
    process.stderr.write('Wallet service checks could not read the service sources.\n');
    process.exitCode = 1;
  }
}
