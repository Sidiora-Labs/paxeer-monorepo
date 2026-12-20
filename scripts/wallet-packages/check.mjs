import { spawnSync } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const packageNames = ['wallet', 'wallet-vault', 'wallet-core'];
const require = createRequire(path.join(repositoryRoot, 'sdk/wallet-core/package.json'));
const browserGlobals = new Set([
  'window', 'document', 'navigator', 'location', 'localStorage', 'sessionStorage',
  'indexedDB', 'crypto', 'credentials', 'self', 'history', 'screen', 'caches',
  'BroadcastChannel', 'WebSocket', 'Worker', 'SharedWorker', 'ServiceWorker',
  'Notification', 'Image', 'Audio', 'FileReader', 'requestAnimationFrame',
  'cancelAnimationFrame', 'matchMedia', 'fetch',
]);

export function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed (${result.status ?? result.signal}) in ${cwd}`);
  }
}

export async function sourceFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (/^(node_modules|dist|fixtures|__tests__|tests?|coverage)$/.test(entry.name)) continue;
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await sourceFiles(file));
    else if (/\.[cm]?[jt]sx?$/.test(entry.name) && !/\.(test|spec|fixture)\./.test(entry.name)) files.push(file);
  }
  return files.sort();
}

export async function checkSources(directory, { reactAdapter } = {}) {
  const localRequire = createRequire(path.join(directory, 'package.json'));
  let ts;
  try {
    ts = localRequire('typescript');
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    ts = require('typescript');
  }
  const files = await sourceFiles(directory);
  const options = { allowJs: true, noLib: true, types: [], target: ts.ScriptTarget.ESNext };
  const host = ts.createCompilerHost(options);
  host.resolveModuleNames = (names, containingFile) => names.map((name) => {
    if (!name.startsWith('.')) return undefined;
    const resolved = ts.resolveModuleName(name, containingFile, options, host).resolvedModule;
    return resolved && !path.relative(directory, resolved.resolvedFileName).startsWith('..') ? resolved : undefined;
  });
  const program = ts.createProgram(files, options, host);
  const checker = program.getTypeChecker();
  const errors = new Set();
  const report = (node, message) => {
    const file = node.getSourceFile();
    const position = file.getLineAndCharacterOfPosition(node.getStart());
    errors.add(`${file.fileName}:${position.line + 1}:${position.character + 1}: ${message}`);
  };
  const unwrap = (node) => {
    while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) ||
      ts.isTypeAssertionExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node))) {
      node = node.expression;
    }
    return node;
  };
  const isAmbient = (node) => {
    if (node.getSourceFile().isDeclarationFile) return true;
    for (let current = node; current; current = current.parent) {
      if (ts.canHaveModifiers(current) && ts.getModifiers(current)?.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword)) return true;
    }
    return false;
  };
  const hasRuntimeBinding = (symbol) => symbol?.declarations?.some((declaration) =>
    !isAmbient(declaration) && !ts.isInterfaceDeclaration(declaration) && !ts.isTypeAliasDeclaration(declaration));
  const isGlobal = (node, name) => node && ts.isIdentifier(node) && node.text === name &&
    !hasRuntimeBinding(checker.getSymbolAtLocation(node));
  const isAccess = (node) => ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node);
  function memberName(node, scope) {
    if (ts.isPropertyAccessExpression(node)) return node.name.text;
    const { node: key } = resolveValue(node.argumentExpression, scope);
    return key && (ts.isStringLiteralLike(key) || ts.isNumericLiteral(key)) ? key.text : null;
  }
  function memberSymbol(node, scope) {
    const name = memberName(node, scope);
    const { node: receiver } = resolveValue(node.expression, scope);
    return (name !== null && receiver ? checker.getPropertyOfType(checker.getTypeAtLocation(receiver), name) : undefined) ??
      checker.getSymbolAtLocation(ts.isPropertyAccessExpression(node) ? node.name : node.argumentExpression);
  }
  const collectedArrays = new WeakMap();
  const expandingArrays = new Set();
  function expandElements(elements, scope, seen = new Set()) {
    return elements.flatMap((node) => {
      if (ts.isSpreadElement(node)) {
        const expanded = arrayElements(resolveValue(node.expression, scope), seen);
        if (expanded) return expanded;
      }
      // An unresolved spread has unknown length; never count it as a single slot.
      return [{ node, scope }];
    });
  }
  function arrayElements(value, seen = new Set()) {
    if (!value.node || !ts.isArrayLiteralExpression(value.node) || seen.has(value.node) || expandingArrays.has(value.node)) return undefined;
    if (collectedArrays.has(value.node)) return collectedArrays.get(value.node);
    expandingArrays.add(value.node);
    try {
      return expandElements(value.node.elements, value.scope, new Set([...seen, value.node]));
    } finally {
      expandingArrays.delete(value.node);
    }
  }
  function arrayMember(elements, index) {
    for (const element of elements) {
      if (ts.isSpreadElement(element.node) || index-- === 0) return element;
    }
    return undefined;
  }
  function arrayRest(elements, index, scope) {
    let start = 0;
    while (start < index && start < elements.length && !ts.isSpreadElement(elements[start].node)) start++;
    const node = ts.factory.createArrayLiteralExpression();
    // Keep each element's lexical bindings, including elements from nested spreads.
    collectedArrays.set(node, elements.slice(start));
    return { node, scope };
  }
  // Keep the caller's bindings with each argument so forwarded callbacks retain their lexical scope.
  function resolveValue(node, scope, seen = new Set()) {
    node = unwrap(node);
    if (!node || seen.has(node)) return { node, scope };
    seen.add(node);
    if (isAccess(node)) {
      const receiver = resolveValue(node.expression, scope, new Set(seen));
      const key = memberName(node, scope);
      if (receiver.node && ts.isArrayLiteralExpression(receiver.node) && /^(0|[1-9]\d*)$/.test(key ?? '')) {
        const elements = arrayElements(receiver);
        if (!elements) return { node, scope };
        const element = arrayMember(elements, Number(key));
        if (element) return resolveValue(element.node, element.scope, seen);
        return { node: undefined, scope: receiver.scope };
      }
    }
    if (ts.isIdentifier(node) || isAccess(node)) {
      let symbol = ts.isIdentifier(node)
        ? (ts.isShorthandPropertyAssignment(node.parent)
          ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node))
        : memberSymbol(node, scope);
      const bound = scope.get(symbol);
      if (bound) return resolveValue(bound.node, bound.scope, seen);
      if (symbol?.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
      const declaration = symbol?.valueDeclaration;
      if (declaration && !isAmbient(declaration)) {
        if (ts.isVariableDeclaration(declaration) || ts.isPropertyAssignment(declaration) || ts.isPropertyDeclaration(declaration)) {
          if (declaration.initializer) return resolveValue(declaration.initializer, scope, seen);
        } else if (ts.isFunctionLike(declaration) || ts.isClassDeclaration(declaration)) {
          return { node: declaration, scope };
        }
      }
    }
    return { node, scope };
  }
  const isGlobalObject = (node, scope) => {
    const value = resolveValue(node, scope);
    return isGlobal(value.node, 'globalThis') || isGlobal(value.node, 'global');
  };
  const forbiddenImport = (node, specifier) => {
    const name = specifier.replaceAll('\\', '/');
    const allowedReact = node.getSourceFile().fileName === reactAdapter && name === 'react';
    if ((!allowedReact && /^(react|react-dom)(\/|$)/.test(name)) || /^next(\/|$)/.test(name) ||
      /(^|\/)apps(\/|$)/.test(name) || name.startsWith('@/')) {
      report(node, `forbidden import: ${specifier}`);
    }
    if (reactAdapter && /(?:^|\/)react(?:\.[cm]?[jt]sx?)?$/.test(name) &&
      (name.startsWith('.') || name === '@sidioralabs/paxeer-wallet/react')) {
      report(node, 'the React adapter must remain an opt-in entry point');
    }
  };
  function imports(node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
      forbiddenImport(node, node.moduleSpecifier.text);
    } else if (ts.isExternalModuleReference(node) && node.expression && ts.isStringLiteralLike(node.expression)) {
      forbiddenImport(node, node.expression.text);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteralLike(node.argument.literal)) {
      forbiddenImport(node, node.argument.literal.text);
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      const argument = node.arguments[0];
      if (argument && ts.isStringLiteralLike(argument)) forbiddenImport(node, argument.text);
      else report(node, 'non-literal module imports cannot be checked');
    }
    ts.forEachChild(node, imports);
  }
  const active = new Set();
  function bindValue(name, argument, initializer, scope) {
    let value = argument && resolveValue(argument.node, argument.scope);
    if ((!value?.node || isGlobal(value.node, 'undefined') || ts.isVoidExpression(value.node) ||
      ts.isOmittedExpression(value.node)) && initializer) {
      eager(initializer, scope);
      value = resolveValue(initializer, scope);
    }
    if (!value?.node) return;
    if (ts.isIdentifier(name)) {
      scope.set(checker.getSymbolAtLocation(name), value);
      return;
    }
    for (const [index, element] of name.elements.entries()) {
      if (ts.isOmittedExpression(element)) continue;
      if (ts.isArrayBindingPattern(name) && element.dotDotDotToken && ts.isArrayLiteralExpression(value.node)) {
        bindValue(element.name, arrayRest(arrayElements(value), index, value.scope), undefined, scope);
        continue;
      }
      const property = element.propertyName ?? element.name;
      const key = ts.isArrayBindingPattern(name) ? String(index)
        : ts.isComputedPropertyName(property) ? resolveValue(property.expression, scope).node?.text : property.text;
      if (element.propertyName && ts.isComputedPropertyName(element.propertyName)) eager(element.propertyName.expression, scope);
      if (key === undefined) continue;
      if (isGlobalObject(value.node, value.scope) && browserGlobals.has(key)) {
        report(element, `browser global read at module load: ${key}`);
      }
      let member;
      if (ts.isArrayLiteralExpression(value.node)) {
        member = /^(0|[1-9]\d*)$/.test(key) ? arrayMember(arrayElements(value), Number(key)) : undefined;
      } else {
        const symbol = checker.getPropertyOfType(checker.getTypeAtLocation(value.node), key);
        readGetters(symbol, value.scope);
        const declaration = symbol?.valueDeclaration;
        if (declaration && !isAmbient(declaration)) {
          const node = ts.isShorthandPropertyAssignment(declaration) ? declaration.name
            : ts.isFunctionLike(declaration) ? declaration : declaration.initializer;
          if (node) member = { node, scope: value.scope };
        }
      }
      bindValue(element.name, member, element.initializer, scope);
    }
  }
  function invoke(node, args, scope) {
    ({ node, scope } = resolveValue(node, scope));
    if (!node || active.has(node)) return;
    active.add(node);
    if (ts.isCallExpression(node) && isAccess(unwrap(node.expression)) && memberName(unwrap(node.expression), scope) === 'bind') {
      const callee = unwrap(node.expression);
      const boundArgs = expandElements(node.arguments, scope).slice(1);
      invoke(callee.expression, [...boundArgs, ...args], scope);
    } else if (ts.isFunctionLike(node)) {
      const local = new Map(scope);
      for (const [index, parameter] of node.parameters.entries()) {
        const argument = parameter.dotDotDotToken ? arrayRest(args, index, scope) : arrayMember(args, index);
        bindValue(parameter.name, argument, parameter.initializer, local);
      }
      if (node.body) eager(node.body, local);
    } else if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      for (const member of node.members) {
        if (ts.isConstructorDeclaration(member)) invoke(member, args, scope);
        else if (ts.isPropertyDeclaration(member) && member.initializer) eager(member.initializer, scope);
      }
    }
    active.delete(node);
  }
  function readGetters(symbol, scope) {
    for (const declaration of symbol?.declarations ?? []) {
      if (ts.isGetAccessorDeclaration(declaration)) invoke(declaration, [], scope);
    }
  }
  function eager(node, scope) {
    if (isAmbient(node) || ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isImportDeclaration(node) ||
      ts.isImportEqualsDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isFunctionLike(node)) return;
    if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      for (const clause of node.heritageClauses ?? []) for (const type of clause.types) eager(type.expression, scope);
      for (const member of node.members) {
        if (member.name && ts.isComputedPropertyName(member.name)) eager(member.name.expression, scope);
        if (ts.isClassStaticBlockDeclaration(member)) eager(member.body, scope);
        if (ts.isPropertyDeclaration(member) && member.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword) && member.initializer) eager(member.initializer, scope);
      }
      return;
    }
    if (ts.isIdentifier(node) && browserGlobals.has(node.text)) {
      const parent = node.parent;
      const propertyName = (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
        (ts.isBindingElement(parent) && parent.propertyName === node) ||
        ((ts.isPropertyAssignment(parent) || ts.isMethodDeclaration(parent)) && parent.name === node && !ts.isComputedPropertyName(parent.name));
      const symbol = ts.isShorthandPropertyAssignment(parent)
        ? checker.getShorthandAssignmentValueSymbol(parent) : checker.getSymbolAtLocation(node);
      if (!propertyName && !hasRuntimeBinding(symbol)) report(node, `browser global read at module load: ${node.text}`);
    }
    if (isAccess(node)) {
      if (isGlobalObject(node.expression, scope)) {
        const name = memberName(node, scope);
        if (name === null || browserGlobals.has(name)) report(node, `browser global read at module load: ${name ?? 'computed global property'}`);
      }
      let target = node;
      while (target.parent && unwrap(target.parent) === node) target = target.parent;
      const parent = target.parent;
      const assignment = ts.isBinaryExpression(parent) && parent.left === target &&
        parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
      const update = (ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) &&
        parent.operand === target &&
        (parent.operator === ts.SyntaxKind.PlusPlusToken || parent.operator === ts.SyntaxKind.MinusMinusToken);
      const writeOnly = assignment &&
        parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
      const symbol = memberSymbol(node, scope);
      if (!writeOnly) readGetters(symbol, scope);
      if (assignment || update) {
        for (const declaration of symbol?.declarations ?? []) {
          if (ts.isSetAccessorDeclaration(declaration)) invoke(declaration, assignment ? [{ node: parent.right, scope }] : [], scope);
        }
      }
    }
    if (ts.isVariableDeclaration(node) && !ts.isIdentifier(node.name) && node.initializer) {
      eager(node.initializer, scope);
      bindValue(node.name, { node: node.initializer, scope }, undefined, scope);
      return;
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const args = expandElements(node.arguments ?? [], scope);
      invoke(node.expression, args, scope);
      if (ts.isNewExpression(node) && isGlobal(resolveValue(node.expression, scope).node, 'Promise') && args[0]) {
        invoke(args[0].node, [], args[0].scope);
      }
      const callee = unwrap(node.expression);
      if (isAccess(callee)) {
        const method = memberName(callee, scope);
        if (method === 'call') invoke(callee.expression, args.slice(1), scope);
        if (method === 'apply') {
          const list = args[1] && resolveValue(args[1].node, args[1].scope);
          const applied = list && arrayElements(list);
          invoke(callee.expression, applied ?? [], scope);
        }
        if (['forEach', 'map', 'flatMap', 'filter', 'reduce', 'reduceRight', 'some', 'every', 'find', 'findIndex', 'sort'].includes(method)) {
          for (const argument of args) invoke(argument.node, [], argument.scope);
        }
      }
    }
    ts.forEachChild(node, (child) => eager(child, scope));
  }
  for (const source of program.getSourceFiles()) {
    imports(source);
    eager(source, new Map());
  }
  if (errors.size) throw new Error([...errors].join('\n'));
  return files;
}

export async function checkPackage(directory) {
  const manifest = JSON.parse(await readFile(path.join(directory, 'package.json'), 'utf8'));
  await checkSources(path.join(directory, 'src'), {
    reactAdapter: manifest.name === '@sidioralabs/paxeer-wallet' ? path.join(directory, 'src/react.ts') : undefined,
  });
  run('pnpm', ['--ignore-workspace', 'run', 'build'], directory);
  await checkExports(directory);
  console.log(`Checked ${manifest.name}@${manifest.version}`);
}

export async function checkExports(directory, { distribution = false } = {}) {
  const manifest = JSON.parse(await readFile(path.join(directory, 'package.json'), 'utf8'));
  if (!manifest.exports) throw new Error(`${manifest.name} must declare package exports`);
  for (const [entry, conditions] of Object.entries(manifest.exports)) {
    for (const target of new Set(typeof conditions === 'string' ? [conditions] : Object.values(conditions))) {
      if (typeof target !== 'string' || !target.startsWith('./') || target.split(/[\\/]/).includes('..')) {
        throw new Error(`${manifest.name} ${entry} must export files inside the package`);
      }
      if (distribution && !target.startsWith('./dist/')) {
        throw new Error(`${manifest.name} ${entry} must export only dist files`);
      }
      if (!(await stat(path.join(directory, target))).isFile()) throw new Error(`Missing export: ${target}`);
    }
  }
}

export async function main(args = process.argv.slice(2)) {
  if (args.length > 1) throw new Error('Usage: node scripts/wallet-packages/check.mjs [package]');
  const selected = args.length ? args[0].replace(/^@sidioralabs\/paxeer-/, '').replace(/^sdk\//, '') : null;
  if (selected && !packageNames.includes(selected)) throw new Error(`Unknown wallet package: ${args[0]}`);
  for (const name of selected ? [selected] : packageNames) {
    await checkPackage(path.join(repositoryRoot, 'sdk', name));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
