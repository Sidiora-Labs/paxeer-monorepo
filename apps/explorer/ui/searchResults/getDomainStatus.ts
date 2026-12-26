import type { SearchResultDomain } from 'types/api/search';

import dayjs from 'lib/date/dayjs';

type Info = Pick<SearchResultDomain['ens_info'], 'active' | 'expiry_date' | 'protocol'>;

export default function getDomainStatus(info: Info) {
  if (info.active === false) {
    return 'Expired';
  }
  if (info.protocol?.id === 'pax') {
    return 'Active';
  }
  return info.expiry_date ? ` expires ${ dayjs(info.expiry_date).fromNow() }` : '';
}
