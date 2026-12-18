import { Box, Card } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import React from 'react';

import { route } from 'nextjs-routes';

import { Button } from 'toolkit/chakra/button';
import { Link } from 'toolkit/chakra/link';
import IconSvg from 'ui/shared/IconSvg';
import { EmptyState } from 'ui/shared/scan';

const NotFound = () => {
  const invalidAddress = /^\/address\/0x/i.test(useRouter().asPath);

  return (
    <Card.Root mt={ 6 }>
      <EmptyState
        icon={ <IconSvg name="error-pages/404" boxSize={ 9 }/> }
        title={ <Box as="h1" fontWeight="semibold">{ invalidAddress ? 'Invalid address' : 'Page not found' }</Box> }
        description={ (
          <>
            <p>Check the link or search for a block, transaction or address.</p>
            <Button asChild display="inline-flex" w="fit-content" mt={ 5 } size="sm">
              <Link href={ route({ pathname: '/' }) } variant="plain">Back to home</Link>
            </Button>
          </>
        ) }
      />
    </Card.Root>
  );
};

export default NotFound;
