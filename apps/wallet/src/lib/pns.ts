import { ethers } from 'ethers';
import { createNamesClient, namesConfig, type NamesPorts } from '@sidioralabs/paxeer-wallet-core/names';
import { PAXEER_CONFIG, getActiveRpcUrl } from '@/lib/constants';

export * from '@sidioralabs/paxeer-wallet-core/names';

export const PNS_CHAIN_ID = PAXEER_CONFIG.chainId;
export const namesPorts: NamesPorts = {
  config: () =>
    namesConfig({
      controller: process.env.NEXT_PUBLIC_PNS_CONTROLLER,
      publicResolver: process.env.NEXT_PUBLIC_PNS_PUBLIC_RESOLVER,
      reverseRegistrar: process.env.NEXT_PUBLIC_PNS_REVERSE_REGISTRAR,
      apiBase: process.env.NEXT_PUBLIC_PNS_API_BASE || '/wallet/api/pns',
      shellDomain: process.env.NEXT_PUBLIC_PNS_SHELL_DOMAIN,
    }),
  chainId: PNS_CHAIN_ID,
  getProvider: () => new ethers.JsonRpcProvider(getActiveRpcUrl()),
};

export const {
  readPnsContracts,
  pnsConfigured,
  fetchOwnedDomains,
  fetchDomainDetail,
  fetchDomainEvents,
  fetchAddressName,
  lookup,
  checkAvailability,
  getRentPrice,
  getMinCommitmentAge,
  getWebsite,
  setWebsite,
  websiteUrl,
  commitName,
  register,
  renew,
  transfer,
  setPrimary,
} = createNamesClient(namesPorts);

export {
  lookup as lookupDomain,
  register as registerName,
  renew as renewName,
  transfer as transferName,
  setPrimary as setPrimaryName,
};
