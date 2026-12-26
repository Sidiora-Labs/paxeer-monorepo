import type { Domain } from '@blockscout/bens-types';

import useApiQuery from 'lib/api/useApiQuery';

import { paxNames } from './paxNames';

export default function useDomainActivity(domain?: Domain) {
  // Older responses have expiry_date but no indexed time. Ask the same
  // index to compare expiry with its block timestamp, never the local clock.
  const verify = paxNames && domain?.protocol?.id === 'pax' && domain.active === undefined;
  const query = useApiQuery('bens:domains_lookup', {
    queryParams: { name: domain?.name, only_active: true, protocols: [ 'pax' ] },
    queryOptions: { enabled: verify, gcTime: 0 },
  });

  if (!verify) {
    return { active: domain?.active };
  }
  if (query.isError && query.error.status !== 404) {
    return { unavailable: true };
  }
  if (query.isPending || query.isFetching) {
    return { pending: true };
  }
  const current = query.data?.items.find(item => item.id === domain.id);
  if (current && (current.owner?.hash !== domain.owner?.hash || current.registration_date !== domain.registration_date)) {
    return { changed: true };
  }
  return { active: Boolean(current) };
}
