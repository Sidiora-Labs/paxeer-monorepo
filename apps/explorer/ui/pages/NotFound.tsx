import { Box, Card } from '@chakra-ui/react';
import React from 'react';

import { route } from 'nextjs-routes';

import { Button } from 'toolkit/chakra/button';
import { Link } from 'toolkit/chakra/link';
import IconSvg from 'ui/shared/IconSvg';
import { EmptyState } from 'ui/shared/scan';

const NotFound = () => (
  <Card.Root mt={ 6 }>
    <EmptyState
      icon={ <IconSvg name="error-pages/404" boxSize={ 9 }/> }
      title={ <Box as="h1" fontWeight="semibold">Page not found</Box> }
      description={ (
        <>
          <p>This page is no longer explorable! If you are lost, use the search bar to find what you are looking for.</p>
          <Button asChild display="inline-flex" w="fit-content" mt={ 5 } size="sm">
            <Link href={ route({ pathname: '/' }) } variant="plain">Back to home</Link>
          </Button>
        </>
      ) }
    />
  </Card.Root>
);

export default NotFound;
