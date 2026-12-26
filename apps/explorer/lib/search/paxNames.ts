import type { Domain } from '@blockscout/bens-types';
import type { SearchResultDomain } from 'types/api/search';
import type { QuickSearchResultItem } from 'types/client/search';

import config from 'configs/app';

const feature = config.features.nameServices;
const enabled = feature.isEnabled && feature.ens.isEnabled;
export const paxNames = enabled && feature.ens.protocols?.includes('pax');
export const legacyNamesEnabled = enabled && !paxNames;

// The native lookup accepts one complete label or name. Filter fragments within a page instead.
export function isNameFragment(term: string) {
  return paxNames && Boolean(term) && !term.toLowerCase().endsWith('.pax');
}

export function matchNames(items: Array<Domain>, term: string) {
  const value = term.trim().toLowerCase();
  return items.filter(item => item.protocol?.id === 'pax' && (
    isNameFragment(value) ? item.name.toLowerCase().includes(value) : item.name.toLowerCase() === value
  ));
}

export function nameResult(domain: Domain): SearchResultDomain {
  const hash = domain.resolved_address?.hash ?? null;
  return {
    type: 'ens_domain',
    name: domain.name,
    address_hash: hash,
    is_smart_contract_address: false,
    is_smart_contract_verified: false,
    ens_info: {
      active: domain.active,
      name: domain.name,
      address_hash: hash,
      names_count: 1,
      protocol: domain.protocol,
      expiry_date: domain.expiry_date,
    },
  };
}

export function withoutUnverifiedNames<T extends QuickSearchResultItem>(items: Array<T>) {
  if (legacyNamesEnabled) {
    return items;
  }

  return items.filter(item => item.type !== 'ens_domain').map(item =>
    'ens_info' in item && item.ens_info ? { ...item, ens_info: null } : item,
  );
}
