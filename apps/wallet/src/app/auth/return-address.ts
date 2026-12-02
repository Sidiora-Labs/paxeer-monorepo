import { defineStorageRepository } from '@/platform/storage/registry';

export function walletReturnAddress(value: unknown, origin: string): string | null {
  if (
    typeof value !== 'string' ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\')
  )
    return null;
  try {
    const url = new URL(value, origin);
    if (
      url.origin !== origin ||
      !url.pathname.startsWith('/wallet/') ||
      url.pathname.startsWith('/wallet/auth/')
    )
      return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

export const signInReturnRepository = defineStorageRepository<string | null>({
  id: 'sign-in-return',
  key: 'paxport:v1:sign-in-return',
  owner: 'onboarding',
  schema: 'wallet path | null',
  version: 1,
  area: 'session',
  sensitivity: 'private-metadata',
  retention: 'Until sign-in completes in this tab',
  quotaBytes: 4096,
  migration: 'No legacy record',
  resetOn: ['reset', 'logout', 'account-removal', 'uninstall'],
  corruption: 'reset-and-signal',
  prohibitedData: ['credentials', 'codes', 'keys', 'PINs'],
  fallback: () => null,
  parse: (input) => {
    if (input === null) return null;
    if (typeof input !== 'string' || input.length > 2048)
      throw new TypeError('Invalid wallet path');
    return input;
  },
});

export function rememberSignInReturn(): void {
  const query = new URLSearchParams(window.location.search);
  if (
    (query.get('onboarding') === 'embedded-signin' ||
      window.history.state?.onboardingRetry === true) &&
    walletReturnAddress(signInReturnRepository.read(), window.location.origin)
  )
    return;
  query.delete('onboarding');
  const search = query.size ? `?${query}` : '';
  const target = walletReturnAddress(
    `${window.location.pathname}${search}${window.location.hash}`,
    window.location.origin
  );
  if (target) signInReturnRepository.write(target);
}

export function signInDestination(): string {
  return walletReturnAddress(signInReturnRepository.read(), window.location.origin) ?? '/wallet/';
}

export function walletRouterAddress(address: string): string {
  return address.slice('/wallet'.length) || '/';
}
