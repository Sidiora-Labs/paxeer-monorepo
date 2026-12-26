import React from 'react';

import type * as bens from '@blockscout/bens-types';

import dayjs from 'lib/date/dayjs';
import useDomainActivity from 'lib/search/useDomainActivity';
import { TableCell, TableRow } from 'toolkit/chakra/table';
import AddressEntity from 'ui/shared/entities/address/AddressEntity';
import EnsEntity from 'ui/shared/entities/ens/EnsEntity';
import TimeWithTooltip from 'ui/shared/time/TimeWithTooltip';

type Props = bens.Domain & {
  isLoading?: boolean;
};

const NameDomainsTableItem = (props: Props) => {
  const {
    isLoading,
    name,
    resolved_address: resolvedAddress,
    registration_date: registrationDate,
    expiry_date: expiryDate,
    protocol,
  } = props;
  const activity = useDomainActivity(isLoading ? undefined : props);

  return (
    <TableRow>
      <TableCell verticalAlign="middle">
        { activity.unavailable || activity.changed ? 'Name activity unavailable' : (
          <EnsEntity domain={ name } protocol={ protocol } expired={ activity.active === false }
            isLoading={ isLoading || activity.pending } fontWeight="semibold"/>
        ) }
      </TableCell>
      <TableCell verticalAlign="middle">
        { resolvedAddress && <AddressEntity address={ resolvedAddress } isLoading={ isLoading } fontWeight="medium"/> }
      </TableCell>
      <TableCell verticalAlign="middle" pl={ 9 }>
        <TimeWithTooltip timestamp={ registrationDate } isLoading={ isLoading }/>
      </TableCell>
      <TableCell verticalAlign="middle">
        <TimeWithTooltip
          timestamp={ expiryDate }
          isLoading={ isLoading }
          timeFormat={ protocol?.id === 'pax' ? 'absolute' : undefined }
          color={ protocol?.id !== 'pax' && expiryDate && dayjs(expiryDate).diff(dayjs(), 'day') < 30 ? 'text.error' : 'inherit' }
        />
      </TableCell>
    </TableRow>
  );
};

export default React.memo(NameDomainsTableItem);
