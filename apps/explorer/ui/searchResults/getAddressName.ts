import type { SearchResultAddressOrContract, SearchResultMetadataTag } from 'types/api/search';

import { getRegistryEntry } from 'lib/address/registry';

export interface AddressName {
  text: string;
  domain?: SearchResultAddressOrContract['ens_info'];
}

export default function getAddressName(data: SearchResultAddressOrContract | SearchResultMetadataTag, searchTerm: string) {
  const registry = getRegistryEntry(data.address_hash, data.type === 'contract' || data.is_smart_contract_address);
  const names: Array<AddressName> = [];
  if (data.name) {
    names.push({ text: data.name });
  }
  if (data.ens_info?.name) {
    names.push({ text: data.ens_info.name, domain: data.ens_info });
  }
  if (registry?.name) {
    names.push({ text: registry.name });
  }
  const term = searchTerm.trim().toLowerCase();
  return names.find(name => name.text.toLowerCase().includes(term)) ?? names[0];
}
