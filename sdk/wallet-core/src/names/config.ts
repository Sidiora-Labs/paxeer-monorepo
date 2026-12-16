export interface NamesEnvironment {
  controller?: string;
  publicResolver?: string;
  reverseRegistrar?: string;
  apiBase?: string;
  shellDomain?: string;
}

export type NamesSetting = 'controller' | 'publicResolver' | 'reverseRegistrar';
export type NamesContracts = Readonly<Record<NamesSetting, string>>;

type NamesSettings = {
  readonly missing: readonly NamesSetting[];
  readonly invalid: readonly NamesSetting[];
  readonly apiBase: string;
  readonly shellDomain?: string;
};

export type NamesConfig = NamesSettings &
  (
    | { readonly enabled: true; readonly contracts: NamesContracts }
    | { readonly enabled: false; readonly contracts: null }
  );

export function namesConfig(env: NamesEnvironment): NamesConfig {
  const keys = ['controller', 'publicResolver', 'reverseRegistrar'] as const;
  const missing = keys.filter((key) => !env[key]?.trim());
  const invalid = keys.filter((key) => {
    const value = env[key];
    return value?.trim() && (!/^0x[0-9a-fA-F]{40}$/.test(value) || /^0x0{40}$/i.test(value));
  });
  const settings = {
    missing: Object.freeze(missing),
    invalid: Object.freeze(invalid),
    apiBase: (env.apiBase ?? '').replace(/\/+$/, ''),
    shellDomain: env.shellDomain,
  };
  if (missing.length || invalid.length)
    return Object.freeze({ ...settings, enabled: false, contracts: null });
  return Object.freeze({
    ...settings,
    enabled: true,
    contracts: Object.freeze({
      controller: env.controller!.toLowerCase(),
      publicResolver: env.publicResolver!.toLowerCase(),
      reverseRegistrar: env.reverseRegistrar!.toLowerCase(),
    }),
  });
}

export class PnsNotConfiguredError extends Error {
  constructor(
    readonly missing: readonly NamesSetting[] = [],
    readonly invalid: readonly NamesSetting[] = []
  ) {
    const details = [
      missing.length ? `missing ${missing.join(', ')}` : '',
      invalid.length ? `invalid ${invalid.join(', ')}` : '',
    ].filter(Boolean);
    super(`name service not configured${details.length ? `: ${details.join('; ')}` : ''}`);
    this.name = 'PnsNotConfiguredError';
  }
}
