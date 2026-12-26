import { Box, Flex } from '@chakra-ui/react';
import type { Channel } from 'phoenix';
import React from 'react';

import type { Address } from 'types/api/address';
import type { SmartContract } from 'types/api/contract';

import { isLaunchpadSurfaceRuntime, LAUNCHPAD_SURFACE_ADDRESS } from 'lib/contracts/launchpadSurfaces';
import { Alert } from 'toolkit/chakra/alert';
import { Link } from 'toolkit/chakra/link';
import AddressEntity from 'ui/shared/entities/address/AddressEntity';

import { getVerifiedTwin } from '../utils';
import ContractDetailsAlertProxyPattern from './ContractDetailsAlertProxyPattern';
import ContractDetailsAlertVerificationStatus from './ContractDetailsAlertVerificationStatus';
import ContractRetiredAlert from './ContractRetiredAlert';
import useRetiredContract from './useRetiredContract';

export interface Props {
  data: SmartContract | undefined;
  isLoading: boolean;
  addressData: Address;
  channel?: Channel;
  isRetired?: boolean;
}

const ContractDetailsAlerts = ({ data, isLoading, addressData, channel, isRetired: retired = false }: Props) => {
  const isNetworkSurface = !data?.is_verified && isLaunchpadSurfaceRuntime(data?.deployed_bytecode);
  const retiredContract = useRetiredContract({
    addressHash: isNetworkSurface ? undefined : addressData.hash,
    deployedBytecode: isLoading ? undefined : data?.deployed_bytecode,
    isChangedBytecode: !isLoading && Boolean(data?.is_changed_bytecode),
    channel: isNetworkSurface ? undefined : channel,
  });
  const isRetired = retired || retiredContract.isRetired;
  const twin = !retiredContract.isChanged && getVerifiedTwin(data);

  if (retiredContract.isLoading) {
    // Allow for the replacement link and the lines that wrap around it on narrow screens.
    return <Alert status="warning" loading minH={{ base: '90px', lg: '46px' }} mb={ 6 }/>;
  }

  return (
    <Flex flexDir="column" rowGap={ 1 } mb={ 6 } _empty={{ display: 'none' }}>
      { data?.is_blueprint && (
        <Box>
          <span>This is an </span>
          <Link external href="https://eips.ethereum.org/EIPS/eip-5202">ERC-5202 Blueprint contract</Link>
        </Box>
      ) }
      { !isRetired && (
        <ContractDetailsAlertVerificationStatus data={ data } isLoading={ isLoading } addressData={ addressData }/>
      ) }
      { isNetworkSurface && (
        <Alert status="info" whiteSpace="pre-wrap">
          <span>This contract is run by the network itself, so there is no contract source to verify here. Its code passes every call on to{ ' ' }
            <AddressEntity address={{ hash: LAUNCHPAD_SURFACE_ADDRESS, is_contract: true }} truncation="constant" fontSize="sm" fontWeight="500"/>
          </span>
        </Alert>
      ) }
      { !isNetworkSurface && addressData.proxy_type && !isRetired && (
        <ContractDetailsAlertProxyPattern
          type={ addressData.proxy_type }
          isLoading={ isLoading }
          conflictingImplementations={ data?.conflicting_implementations ?? undefined }
        />
      ) }
      { isRetired ? <ContractRetiredAlert replacement={ retiredContract.replacement } hasSource={ Boolean(data?.source_code) }/> :
        !isNetworkSurface && retiredContract.isChanged && (
          <Alert status="warning">
            Warning! Contract bytecode has been changed and does not match the verified one. Therefore, interaction with this smart contract may be risky.
          </Alert>
        ) }
      { !isNetworkSurface && !isRetired && twin && (
        <Alert status="success" whiteSpace="pre-wrap">
          <span>Verified: same code as </span>
          <AddressEntity
            address={{ hash: twin, filecoin: { robust: data?.verified_twin_filecoin_robust_address }, is_contract: true, is_verified: true }}
            truncation="constant"
            fontSize="sm"
            fontWeight="500"
          />
        </Alert>
      ) }
    </Flex>
  );
};

export default React.memo(ContractDetailsAlerts);
