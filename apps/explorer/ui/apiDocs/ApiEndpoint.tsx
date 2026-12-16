import { Box, Flex } from '@chakra-ui/react';
import React from 'react';

import config from 'configs/app';
import CopyToClipboard from 'ui/shared/CopyToClipboard';

const ApiEndpoint = ({ path }: { path: string }) => {
  const api = config.apis.general;
  if (!api) {
    return null;
  }

  const endpoint = `${ api.endpoint }${ api.basePath ?? '' }${ path }`;

  return (
    <Flex align="center" gap={ 2 } bg="raised" borderRadius="control" p={ 3 } mb={ 4 }>
      <Box as="code" minW={ 0 } overflowWrap="anywhere" fontSize="sm">{ endpoint }</Box>
      <CopyToClipboard text={ endpoint }/>
    </Flex>
  );
};

export default React.memo(ApiEndpoint);
