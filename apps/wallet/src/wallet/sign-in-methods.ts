import type { IdentityProvider } from './identity';

export type SignInMethod = 'email' | IdentityProvider;

const SIGN_IN_METHOD_ORDER: readonly SignInMethod[] = [
  'email',
  'google',
  'discord',
  'github',
  'apple',
  'twitter',
];
const DEFAULT_SIGN_IN_METHODS: readonly SignInMethod[] = ['email', 'google', 'github'];

export function parseSignInMethods(text?: string): SignInMethod[] {
  const requested = new Set(text?.split(',').map((name) => name.trim().toLowerCase()));
  const methods = SIGN_IN_METHOD_ORDER.filter((method) => requested.has(method));
  return methods.length ? methods : [...DEFAULT_SIGN_IN_METHODS];
}

export const SIGN_IN_METHODS: readonly SignInMethod[] = parseSignInMethods(
  process.env.NEXT_PUBLIC_SIGN_IN_METHODS
);

export function isSignInMethodEnabled(method: SignInMethod): boolean {
  return SIGN_IN_METHODS.includes(method);
}
