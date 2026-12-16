import { Box, Text } from '@chakra-ui/react';
import React from 'react';

import { Link } from 'toolkit/chakra/link';

const RpcApi = () => {
  return (
    <Box>
      <Text>
        Use these endpoints to migrate an application or request general network data.
        It supports GET and POST requests.
      </Text>
      <Link href="https://docs.blockscout.com/devs/apis/rpc" external mt={ 6 }>View modules</Link>
    </Box>
  );
};

export default React.memo(RpcApi);
