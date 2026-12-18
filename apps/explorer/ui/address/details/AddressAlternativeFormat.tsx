import React from 'react';

import config from 'configs/app';
import { toBech32Address } from 'lib/address/bech32';
import { useSettingsContext } from 'lib/contexts/settings';
import { Hint } from 'toolkit/components/Hint/Hint';
import AddressEntity from 'ui/shared/entities/address/AddressEntity';
import { SummaryItem } from 'ui/shared/scan';

interface Props {
  isLoading?: boolean;
  addressHash: string;
}

const AddressAlternativeFormat = ({ isLoading, addressHash }: Props) => {
  const settingsContext = useSettingsContext();

  if (!settingsContext || config.UI.views.address.hashFormat.availableFormats.length < 2) {
    return null;
  }

  const label = settingsContext.addressFormat === 'bech32' ? 'Hex address' : 'Bech32 address';
  const hint = settingsContext.addressFormat === 'bech32' ? 'The same address in hexadecimal format' : 'The same address in Bech32 format';
  const altHash = settingsContext.addressFormat === 'bech32' ? addressHash : toBech32Address(addressHash);

  return (
    <SummaryItem label={ <>{ label } <Hint label={ hint } inline isLoading={ isLoading }/></> }>
      <AddressEntity
        address={{ hash: altHash }}
        isLoading={ isLoading }
        truncation="constant_long"
        noIcon
        noLink
        noAltHash
      />
    </SummaryItem>
  );
};

export default React.memo(AddressAlternativeFormat);
