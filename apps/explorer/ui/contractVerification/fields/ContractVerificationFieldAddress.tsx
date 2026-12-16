import React from 'react';

import type { FormFields } from '../types';

import { FormFieldAddress } from 'toolkit/components/forms/fields/FormFieldAddress';

import ContractVerificationFormRow from '../ContractVerificationFormRow';

interface Props {
  readOnly?: boolean;
}

const ContractVerificationFieldAddress = ({ readOnly }: Props) => {
  return (
    <ContractVerificationFormRow>
      <FormFieldAddress<FormFields>
        name="address"
        required
        placeholder="Smart contract / Address (0x...)"
        readOnly={ readOnly }
      />
    </ContractVerificationFormRow>
  );
};

export default React.memo(ContractVerificationFieldAddress);
