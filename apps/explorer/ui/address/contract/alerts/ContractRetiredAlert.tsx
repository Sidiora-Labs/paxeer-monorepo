import React from 'react';

import { Alert } from 'toolkit/chakra/alert';
import AddressEntity from 'ui/shared/entities/address/AddressEntity';

interface Props {
  replacement?: string;
  hasSource?: boolean;
}

const ContractRetiredAlert = ({ replacement, hasSource }: Props) => (
  <Alert status="warning">
    This contract was retired by the network and no longer runs.
    { hasSource && ' The source code below is the one it ran before.' }
    { replacement && (
      <>
        { ' It was replaced by ' }
        <AddressEntity address={{ hash: replacement, is_contract: true }} truncation="constant" fontSize="sm" fontWeight="500"/>
      </>
    ) }
  </Alert>
);

export default React.memo(ContractRetiredAlert);
