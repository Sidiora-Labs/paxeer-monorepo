import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";
import {
  keptResolvedWallet,
  walletResolveStarts,
} from "../packages/wallet-connector/src/resolvedWallet.ts";

const first = { id: "wallet" };
const second = { id: "wallet" };
const resolved = { connector: first, provider: { id: "provider" } };

function readSource(path: string) {
  return ts.createSourceFile(
    path,
    readFileSync(new URL(`../${path}`, import.meta.url), "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
}

function descendants(node: ts.Node): ts.Node[] {
  const nodes: ts.Node[] = [];
  ts.forEachChild(node, (child) => {
    nodes.push(child, ...descendants(child));
  });
  return nodes;
}

function aResolvedWalletStaysThroughAReconnectOfItsConnector() {
  for (const status of ["connected", "reconnecting", "connecting"]) {
    assert.strictEqual(keptResolvedWallet(resolved, status, first), resolved);
    assert.equal(walletResolveStarts(resolved, status, first), false);
  }
}

test(aResolvedWalletStaysThroughAReconnectOfItsConnector);

function aResolvedWalletEndsAtTheStatusDisconnected() {
  for (const connector of [first, undefined]) {
    assert.equal(keptResolvedWallet(resolved, "disconnected", connector), null);
    assert.equal(
      walletResolveStarts(resolved, "disconnected", connector),
      false,
    );
  }
}

test(aResolvedWalletEndsAtTheStatusDisconnected);

function aResolvedWalletEndsAtAnotherConnector() {
  assert.deepEqual(second, first);
  assert.notStrictEqual(second, first);
  for (const status of ["connected", "reconnecting"]) {
    assert.equal(keptResolvedWallet(resolved, status, second), null);
  }
  assert.equal(keptResolvedWallet(resolved, "connected", undefined), null);
  assert.equal(walletResolveStarts(resolved, "connected", second), true);
  assert.equal(walletResolveStarts(resolved, "reconnecting", second), false);
}

test(aResolvedWalletEndsAtAnotherConnector);

function aFirstResolveWaitsForTheStatusConnected() {
  for (const status of [
    "connected",
    "reconnecting",
    "connecting",
    "disconnected",
  ]) {
    assert.equal(keptResolvedWallet(null, status, first), null);
  }
  for (const status of ["reconnecting", "connecting", "disconnected"]) {
    assert.equal(walletResolveStarts(null, status, first), false);
  }
  assert.equal(walletResolveStarts(null, "connected", undefined), false);
  assert.equal(walletResolveStarts(null, "connected", first), true);
}

test(aFirstResolveWaitsForTheStatusConnected);

function aLaterRenderOfTheShellStartsNoReconnect() {
  const shell = readSource("apps/web/src/native/PaxeerWorkspace.tsx");
  const config = readSource("packages/paxeer-backend/src/core/wagmi.ts");
  for (const source of [shell, config]) {
    assert.doesNotMatch(source.text, /reconnectOnMount/);
  }
  const exported = shell.statements.find(ts.isExportAssignment);
  assert.ok(exported && !exported.isExportEquals);
  assert.ok(ts.isCallExpression(exported.expression));
  assert.equal(exported.expression.expression.getText(shell), "memo");
  assert.equal(exported.expression.arguments.length, 1);
  assert.equal(
    exported.expression.arguments[0].getText(shell),
    "PaxeerNetwork",
  );
  const memoImport = shell.statements
    .filter(ts.isImportDeclaration)
    .find(
      (node) =>
        ts.isStringLiteral(node.moduleSpecifier) &&
        node.moduleSpecifier.text === "react",
    );
  const bindings = memoImport?.importClause?.namedBindings;
  assert.ok(bindings && ts.isNamedImports(bindings));
  assert.ok(
    bindings.elements.some(
      (node) => node.name.text === "memo" && !node.propertyName,
    ),
  );
  const component = shell.statements.find(
    (node): node is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(node) && node.name?.text === "PaxeerNetwork",
  );
  assert.ok(component?.body);
  assert.equal(component.parameters.length, 0);
  const hooks = descendants(component.body)
    .filter(ts.isCallExpression)
    .map((node) => node.expression.getText(shell))
    .filter((name) => name.startsWith("use"));
  assert.deepEqual(hooks, ["useState"]);
}

test(aLaterRenderOfTheShellStartsNoReconnect);

function theProviderFileTakesItsWalletFromTheKeptValue() {
  const source = readFileSync(
    new URL("../packages/wallet-connector/src/provider.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /\bkeptResolvedWallet\s*\(/);
  assert.match(source, /\bwalletResolveStarts\s*\(/);
  const normalized = source.replace(/\s+/g, " ");
  assert.ok(!normalized.includes("let alive = true; setResolved(null);"));
  assert.ok(
    !normalized.includes(
      'account.status === "connected" && resolved?.connector === account.connector',
    ),
  );
}

test(theProviderFileTakesItsWalletFromTheKeptValue);
