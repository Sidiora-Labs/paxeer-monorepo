import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import {
  isSignInMethodEnabled,
  parseSignInMethods,
  SIGN_IN_METHODS,
  type SignInMethod,
} from './sign-in-methods';

vi.mock('./WalletProvider', () => ({
  useWallet: () => ({ busy: false, error: null }),
}));

beforeAll(async () => {
  await import('../components/onboarding/EmbeddedSignIn');
});

afterEach(() => {
  vi.doUnmock('./sign-in-methods');
  vi.resetModules();
});

function sign_in_methods_default_to_email_google_and_github() {
  expect(parseSignInMethods()).toEqual(['email', 'google', 'github']);
  for (const text of ['', '   ', 'unknown,other']) {
    expect(parseSignInMethods(text)).toEqual(['email', 'google', 'github']);
  }
  expect(SIGN_IN_METHODS).toEqual(parseSignInMethods(process.env.NEXT_PUBLIC_SIGN_IN_METHODS));
  for (const method of ['email', 'google', 'discord', 'github', 'apple', 'twitter'] as const) {
    expect(isSignInMethodEnabled(method)).toBe(SIGN_IN_METHODS.includes(method));
  }
}

function sign_in_methods_keep_each_known_name_once_in_a_fixed_order() {
  expect(
    parseSignInMethods(' TWITTER, GITHUB, unknown, Email , APPLE, GOOGLE, DISCORD, github ')
  ).toEqual(['email', 'google', 'discord', 'github', 'apple', 'twitter']);
  expect(parseSignInMethods(' github, unknown, GOOGLE, github ')).toEqual(['google', 'github']);
  expect(parseSignInMethods(' EMAIL,email ')).toEqual(['email']);
}

async function renderSignIn(methods: readonly SignInMethod[]) {
  vi.resetModules();
  vi.doMock('./sign-in-methods', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./sign-in-methods')>()),
    SIGN_IN_METHODS: methods,
    isSignInMethodEnabled: (method: SignInMethod) => methods.includes(method),
  }));
  const { EmbeddedSignIn } = await import('../components/onboarding/EmbeddedSignIn');
  return renderToStaticMarkup(<EmbeddedSignIn onBack={() => {}} />);
}

function socialButtonLabels(markup: string): string[] {
  return Array.from(
    markup.matchAll(/<button\b[^>]*aria-label="(Google|Discord|GitHub|Apple|X)"[^>]*>/g),
    (match) => match[1]
  );
}

async function sign_in_view_draws_a_button_only_for_a_method_that_is_on() {
  const markup = await renderSignIn(['email', 'google']);
  expect(socialButtonLabels(markup)).toEqual(['Google']);
  expect(markup).toContain('id="signin-email"');
  expect(markup).toContain('for="signin-email"');
  expect(markup).toContain('aria-label="Send code"');
}

async function sign_in_view_draws_no_email_form_when_email_is_off() {
  const markup = await renderSignIn(['google', 'github']);
  expect(socialButtonLabels(markup)).toEqual(['Google', 'GitHub']);
  expect(markup).not.toContain('id="signin-email"');
  expect(markup).not.toContain('for="signin-email"');
  expect(markup).not.toContain('aria-label="Send code"');
}

function applicationSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (['node_modules', '.next', '.git', 'coverage', 'dist'].includes(entry.name)) return [];
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return applicationSources(file);
    return /\.(?:[cm]?js|tsx?)$/.test(entry.name) && !/\.(?:test|spec)\./.test(entry.name)
      ? [file]
      : [];
  });
}

function sign_in_setting_is_named_in_the_files_of_a_release() {
  const root = path.resolve(__dirname, '../../../..');
  const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
  const setting = 'NEXT_PUBLIC_SIGN_IN_METHODS';
  const definition = read('deploy/projects/wallet/wallet-pwa.kvx');
  const dockerfile = /^dockerfile\s*=\s*"([^"]+)"$/m.exec(definition);
  expect(dockerfile).not.toBeNull();
  const image = read(dockerfile![1]);
  const example = read('apps/wallet/.env.example');
  const variables = read('docs/release/variables/app-wallet.md');
  const readme = read('apps/wallet/README.md');
  for (const source of [example, variables, readme, image, definition]) {
    expect(source).toContain(setting);
  }
  expect(example).toMatch(/^# [^\n]+\nNEXT_PUBLIC_SIGN_IN_METHODS=$/m);
  expect(variables).toMatch(/\| `NEXT_PUBLIC_SIGN_IN_METHODS`[^\n]*`email,google,github`/);
  expect(readme).toMatch(/\| `NEXT_PUBLIC_SIGN_IN_METHODS`\s*\| build\s*\|/);
  expect(image).toMatch(/^ARG NEXT_PUBLIC_SIGN_IN_METHODS$/m);
  expect(image).toContain('NEXT_PUBLIC_SIGN_IN_METHODS=$NEXT_PUBLIC_SIGN_IN_METHODS');
  expect(definition).toContain(
    'NEXT_PUBLIC_SIGN_IN_METHODS = "env:WALLET_WALLET_PWA_NEXT_PUBLIC_SIGN_IN_METHODS"'
  );
  expect(definition).toContain('WALLET_WALLET_PWA_NEXT_PUBLIC_SIGN_IN_METHODS = "operator"');

  const reads = applicationSources(path.join(root, 'apps/wallet')).flatMap((file) =>
    Array.from(
      readFileSync(file, 'utf8').matchAll(
        /process\.env(?:\.NEXT_PUBLIC_SIGN_IN_METHODS\b|\[\s*['"]NEXT_PUBLIC_SIGN_IN_METHODS['"]\s*\])/g
      ),
      () => path.relative(root, file)
    )
  );
  expect(reads).toEqual(['apps/wallet/src/wallet/sign-in-methods.ts']);
}

test(
  sign_in_methods_default_to_email_google_and_github.name,
  sign_in_methods_default_to_email_google_and_github
);
test(
  sign_in_methods_keep_each_known_name_once_in_a_fixed_order.name,
  sign_in_methods_keep_each_known_name_once_in_a_fixed_order
);
test(
  sign_in_view_draws_a_button_only_for_a_method_that_is_on.name,
  sign_in_view_draws_a_button_only_for_a_method_that_is_on
);
test(
  sign_in_view_draws_no_email_form_when_email_is_off.name,
  sign_in_view_draws_no_email_form_when_email_is_off
);
test(
  sign_in_setting_is_named_in_the_files_of_a_release.name,
  sign_in_setting_is_named_in_the_files_of_a_release
);
