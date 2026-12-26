import React from 'react';

import type { FormFields } from '../types';

import { FormFieldText } from 'toolkit/components/forms/fields/FormFieldText';

import ContractVerificationFormRow from '../ContractVerificationFormRow';

interface Props {
  isVyper?: boolean;
}

const ContractVerificationFieldCode = ({ isVyper }: Props) => {
  return (
    <ContractVerificationFormRow>
      <FormFieldText<FormFields>
        name="code"
        required
        placeholder="Contract code"
        asComponent="Textarea"
      />
      { isVyper ? null : (
        <span>
          For libraries and inherited dependencies, use a multi-part or standard JSON upload.
          A partial match means the bytecode matches but compiler metadata differs.
          Use the original contract name and source file path to match the compiler metadata.
        </span>
      ) }
    </ContractVerificationFormRow>
  );
};

export default React.memo(ContractVerificationFieldCode);
