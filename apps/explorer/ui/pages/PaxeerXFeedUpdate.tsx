import { Flex } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import React from 'react';

import useApiQuery from 'lib/api/useApiQuery';
import throwOnAbsentParamError from 'lib/errors/throwOnAbsentParamError';
import throwOnResourceLoadError from 'lib/errors/throwOnResourceLoadError';
import getQueryParamString from 'lib/router/getQueryParamString';
import PaxeerXFeedUpdateDetails from 'ui/paxeerX/feed/PaxeerXFeedUpdateDetails';
import TextAd from 'ui/shared/ad/TextAd';
import CopyToClipboard from 'ui/shared/CopyToClipboard';
import HashStringShorten from 'ui/shared/HashStringShorten';
import IconSvg from 'ui/shared/IconSvg';
import { TitleRow } from 'ui/shared/scan';

const PaxeerXFeedUpdate = () => {
  const router = useRouter();
  const hash = getQueryParamString(router.query.hash);
  throwOnAbsentParamError(hash);

  const updateQuery = useApiQuery('general:paxeer_x_feed_update', { pathParams: { hash } });

  if (updateQuery.isError) {
    throwOnResourceLoadError(updateQuery);
  }

  const isLoading = updateQuery.isPending;

  return (
    <Flex direction="column" gap={ 4 }>
      <TitleRow kind="Price update" subject={ <HashStringShorten hash={ hash } type="long"/> }
        icon={ <IconSvg name="transactions" boxSize={ 7 } color="accent"/> }
        actions={ <CopyToClipboard text={ hash } isLoading={ isLoading }/> }/>
      <TextAd/>
      { updateQuery.data ? <PaxeerXFeedUpdateDetails data={ updateQuery.data }/> : null }
    </Flex>
  );
};

export default PaxeerXFeedUpdate;
