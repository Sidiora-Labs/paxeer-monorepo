import React from 'react';

import { Alert } from 'toolkit/chakra/alert';
import AddressEntity from 'ui/shared/entities/address/AddressEntity';

interface Props {
  replacement: string;
}

const ContractRetiredAlert = ({ replacement }: Props) => (
  <Alert status="warning">
    This contract was retired by the network and no longer runs. It was replaced by{ ' ' }
    <AddressEntity
      address={{ hash: replacement, is_contract: true }}
      truncation="constant"
      fontSize="sm"
      fontWeight="500"
    />. The source code below is the one it ran before.
  </Alert>
);

export default React.memo(ContractRetiredAlert);
