import { Box } from '@chakra-ui/react';
import React from 'react';

import { ContentLoader } from 'toolkit/components/loaders/ContentLoader';
import ContractVerificationForm from 'ui/contractVerification/ContractVerificationForm';
import useFormConfigQuery from 'ui/contractVerification/useFormConfigQuery';
import DataFetchAlert from 'ui/shared/DataFetchAlert';
import IconSvg from 'ui/shared/IconSvg';
import { DetailCard, TitleRow } from 'ui/shared/scan';

const ContractVerification = () => {
  const configQuery = useFormConfigQuery(true);

  const content = (() => {
    if (configQuery.isError) {
      return <DataFetchAlert description="The contract verification service is unavailable. Please try again later."/>;
    }

    if (configQuery.isPending) {
      return <ContentLoader/>;
    }

    return (
      <ContractVerificationForm config={ configQuery.data }/>
    );
  })();

  return (
    <>
      <TitleRow icon={ <IconSvg name="contracts/verified" boxSize={ 6 }/> } kind="Verify & publish contract"/>
      <Box mt={ 4 } maxW="720px">
        <DetailCard>
          { content }
        </DetailCard>
      </Box>
    </>
  );
};

export default ContractVerification;
