import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, test } from 'vitest';

// The platform is called incipio wherever a user can read it. The company's name appears only where the
// company itself is meant. Identifiers, storage keys and contract names keep their names and are not
// read here: only string literals, template text and JSX text are.
const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Folders other work owns right now: the legal documents and the trading widgets. */
const EXCLUDED = ['app/docs/', 'widgets/trading/'];

/** Contract and ABI names written as strings (`SidioraFactory`, `SidioraNFT`, ...) name contracts, not the product. */
const CONTRACT_NAME = /^Sidiora[A-Z][A-Za-z0-9]*$/;

type Reason =
  | 'the company name, written once for the copyright line and the operator'
  | 'company contact'
  | 'statement issued by the gateway and checked before signing'
  | 'message signed for the chat service, checked by it'
  | 'developer console only'
  | 'names the SidioraAdapter contract';

/**
 * Every remaining "Sidiora" in text, each with its reason. An entry is named by its file and a piece of
 * the text; every entry must still match, so a stale entry fails too.
 */
const ALLOWED: ReadonlyArray<{ file: string; text: string; reason: Reason }> = [
  { file: 'core/brand.ts', text: 'Sidiora', reason: 'the company name, written once for the copyright line and the operator' },
  { file: 'widgets/profile/account-panel.tsx', text: 'https://t.me/Sidiorafunsupport', reason: 'company contact' },
  { file: 'widgets/terminal/status-bar/balances.tsx', text: 'https://t.me/Sidiorafunsupport', reason: 'company contact' },
  { file: 'shell/sign-in-modal.tsx', text: 'Sign in to Sidiora.', reason: 'statement issued by the gateway and checked before signing' },
  { file: 'widgets/profile/use-account-session.ts', text: 'Sign in to Sidiora.', reason: 'statement issued by the gateway and checked before signing' },
  { file: 'core/wallet-sdk/auth.ts', text: 'Sign in to Sidiora.', reason: 'statement issued by the gateway and checked before signing' },
  { file: 'core/clients/chat-auth.ts', text: 'Sidiora Auth', reason: 'message signed for the chat service, checked by it' },
  { file: 'core/report-error.ts', text: '[Sidiora]', reason: 'developer console only' },
  { file: 'core/analytics.ts', text: '[Sidiora Analytics]', reason: 'developer console only' },
  { file: 'widgets/meta-ag/domain.ts', text: 'Sidiora adapter', reason: 'names the SidioraAdapter contract' },
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'test-fixtures' ? [] : sourceFiles(path);
    if (!/\.(ts|tsx)$/.test(entry.name) || /\.(test|test-support|fixtures?)\.(ts|tsx)$/.test(entry.name)) return [];
    return [path];
  });
}

/** String literals, template pieces and JSX text of one file. */
function texts(path: string): string[] {
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      found.push(node.text);
    } else if (ts.isJsxText(node)) {
      found.push(node.getText());
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

test('noUserVisibleStringCallsTheProductSidiora', () => {
  const files = sourceFiles(srcDir)
    .map(path => ({ path, file: relative(srcDir, path).split('\\').join('/') }))
    .filter(({ file }) => !EXCLUDED.some(prefix => file.startsWith(prefix)));
  expect(files.length).toBeGreaterThan(100);
  const offenders: string[] = [];
  const used = new Set<(typeof ALLOWED)[number]>();
  for (const { path, file } of files) {
    for (const text of texts(path)) {
      if (!text.includes('Sidiora') || CONTRACT_NAME.test(text.trim())) continue;
      const allowed = ALLOWED.find(entry => entry.file === file && text.includes(entry.text));
      if (allowed) used.add(allowed);
      else offenders.push(`${file}: ${JSON.stringify(text.trim())}`);
    }
  }
  expect(offenders, 'text that calls the product Sidiora').toEqual([]);
  expect(ALLOWED.filter(entry => !used.has(entry)), 'allowed entries that no longer match').toEqual([]);

  // The text files served beside the app say the same.
  const publicDir = join(srcDir, '../public');
  expect(readFileSync(join(publicDir, 'llms.txt'), 'utf8')).not.toContain('Sidiora Launch');
  expect(readFileSync(join(publicDir, 'llms.txt'), 'utf8').split('\n')[0]).toBe('incipio');
});
