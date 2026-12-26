import React from 'react';

import type * as bens from '@blockscout/bens-types';

import dayjs from 'lib/date/dayjs';
import useDomainActivity from 'lib/search/useDomainActivity';
import { Skeleton } from 'toolkit/chakra/skeleton';
import NameDomainExpiryStatus from 'ui/nameDomain/NameDomainExpiryStatus';
import AddressEntity from 'ui/shared/entities/address/AddressEntity';
import EnsEntity from 'ui/shared/entities/ens/EnsEntity';
import ListItemMobileGrid from 'ui/shared/ListItemMobile/ListItemMobileGrid';
import Time from 'ui/shared/time/Time';

interface Props extends bens.Domain {
  isLoading: boolean;
}

const NameDomainsListItem = (props: Props) => {
  const {
    name,
    isLoading,
    resolved_address: resolvedAddress,
    registration_date: registrationDate,
    expiry_date: expiryDate,
    protocol,
  } = props;
  const activity = useDomainActivity(isLoading ? undefined : props);
  return (
    <ListItemMobileGrid.Container gridTemplateColumns="fit-content(35%) minmax(0, 1fr)">
      <ListItemMobileGrid.Label isLoading={ isLoading }>Domain</ListItemMobileGrid.Label>
      <ListItemMobileGrid.Value css={{ '& [data-entity-link]': { marginBlock: 0 } }}>
        { activity.unavailable || activity.changed ? 'Name activity unavailable' : (
          <EnsEntity domain={ name } protocol={ protocol } expired={ activity.active === false }
            isLoading={ isLoading || activity.pending } fontWeight="medium"/>
        ) }
      </ListItemMobileGrid.Value>

      { resolvedAddress && (
        <>
          <ListItemMobileGrid.Label isLoading={ isLoading }>Address</ListItemMobileGrid.Label>
          <ListItemMobileGrid.Value>
            <AddressEntity address={ resolvedAddress } isLoading={ isLoading } fontWeight="medium"/>
          </ListItemMobileGrid.Value>
        </>
      ) }

      { registrationDate && (
        <>
          <ListItemMobileGrid.Label isLoading={ isLoading }>Registered on</ListItemMobileGrid.Label>
          <ListItemMobileGrid.Value>
            <Skeleton loading={ isLoading }>
              <Time timestamp={ registrationDate }/>
              <div> { dayjs(registrationDate).fromNow() }</div>
            </Skeleton>
          </ListItemMobileGrid.Value>
        </>
      ) }

      { expiryDate && (
        <>
          <ListItemMobileGrid.Label isLoading={ isLoading }>Expiration date</ListItemMobileGrid.Label>
          <ListItemMobileGrid.Value>
            <Skeleton loading={ isLoading } whiteSpace="pre-wrap">
              <Time timestamp={ expiryDate } display="block"/>
              { protocol?.id !== 'pax' && <NameDomainExpiryStatus date={ expiryDate }/> }
            </Skeleton>
          </ListItemMobileGrid.Value>
        </>
      ) }
    </ListItemMobileGrid.Container>
  );
};

export default React.memo(NameDomainsListItem);
