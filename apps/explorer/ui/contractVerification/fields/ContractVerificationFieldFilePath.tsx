import React from 'react';

import type { FormFields } from '../types';

import { FormFieldText } from 'toolkit/components/forms/fields/FormFieldText';

import ContractVerificationFormRow from '../ContractVerificationFormRow';

const ContractVerificationFieldFilePath = () => (
  <ContractVerificationFormRow>
    <FormFieldText<FormFields>
      name="file_path"
      placeholder="Source file path (optional)"
      rules={{ maxLength: 255 }}
    />
    <span>Use the path from the compiler input, such as contracts/MyContract.sol, when it is known.</span>
  </ContractVerificationFormRow>
);

export default React.memo(ContractVerificationFieldFilePath);
