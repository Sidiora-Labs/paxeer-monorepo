// Pass the address object and any chain or display options supported by AddressEntity.
import React from 'react';

import AddressEntity, { type EntityProps } from 'ui/shared/entities/address/AddressEntity';

export default function AddressCell(props: EntityProps) {
  return <AddressEntity noIcon truncation="constant" { ...props }/>;
}
