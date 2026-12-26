import React from 'react';

import type { SmartContractVerificationConfig } from 'types/client/contract';

import ContractVerificationMethod from '../ContractVerificationMethod';
import ContractVerificationFieldCompiler from '../fields/ContractVerificationFieldCompiler';
import ContractVerificationFieldFilePath from '../fields/ContractVerificationFieldFilePath';
import ContractVerificationFieldName from '../fields/ContractVerificationFieldName';
import ContractVerificationFieldSources from '../fields/ContractVerificationFieldSources';
import VerificationHeading from '../VerificationHeading';

const FILE_TYPES = [ '.json' as const ];

const ContractVerificationVyperStandardInput = ({ config }: { config: SmartContractVerificationConfig }) => {
  return (
    <ContractVerificationMethod title="Contract verification via Vyper (standard JSON input) ">
      <VerificationHeading>Compiler</VerificationHeading>
      <ContractVerificationFieldCompiler config={ config } isVyper/>
      <VerificationHeading>Sources</VerificationHeading>
      <ContractVerificationFieldName hint="Enter the contract name exactly as it appears in the compiler output."/>
      <ContractVerificationFieldFilePath/>
      <ContractVerificationFieldSources
        fileTypes={ FILE_TYPES }
        title="Standard Input JSON"
        hint="Upload the standard input JSON file created during contract compilation."
        required
      />
    </ContractVerificationMethod>
  );
};

export default React.memo(ContractVerificationVyperStandardInput);
