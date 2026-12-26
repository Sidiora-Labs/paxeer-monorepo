import { VStack } from '@chakra-ui/react';
import type { Channel } from 'phoenix';
import React from 'react';

import type { SmartContractConflictingImplementation, SmartContractProxyType } from 'types/api/contract';

import ContractCodeProxyPattern from '../alerts/ContractDetailsAlertProxyPattern';
import ContractRetiredAlert from '../alerts/ContractRetiredAlert';
import useRetiredContract from '../alerts/useRetiredContract';
import ConnectWalletAlert from './alerts/ConnectWalletAlert';
import ContractCustomAbiAlert from './alerts/ContractCustomAbiAlert';

interface Props {
  isLoading?: boolean;
  isCustomAbi?: boolean;
  proxyType?: SmartContractProxyType;
  conflictingImplementations?: Array<SmartContractConflictingImplementation>;
  addressHash?: string;
  isChangedBytecode?: boolean;
  deployedBytecode?: string | null;
  channel?: Channel;
}

const ContractMethodsAlerts = ({
  isLoading,
  isCustomAbi,
  proxyType,
  conflictingImplementations,
  addressHash,
  isChangedBytecode,
  deployedBytecode,
  channel,
}: Props) => {
  const retiredContract = useRetiredContract({ addressHash, isChangedBytecode: Boolean(isChangedBytecode), deployedBytecode, channel });

  return (
    <VStack gap={ 1 } alignItems="stretch">
      { retiredContract.isRetired && <ContractRetiredAlert replacement={ retiredContract.replacement }/> }
      <ConnectWalletAlert isLoading={ isLoading }/>
      { !retiredContract.isRetired && proxyType && (
        <ContractCodeProxyPattern isLoading={ isLoading } type={ proxyType } conflictingImplementations={ conflictingImplementations }/>
      ) }
      { isCustomAbi && <ContractCustomAbiAlert isLoading={ isLoading }/> }
    </VStack>
  );
};

export default React.memo(ContractMethodsAlerts);
