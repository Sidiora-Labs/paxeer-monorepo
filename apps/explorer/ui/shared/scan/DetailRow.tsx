// Give the label without punctuation, optional help text, and the value as children.
import { Box, chakra, Flex, Grid } from '@chakra-ui/react';
import React from 'react';

import { Tooltip } from 'toolkit/chakra/tooltip';

export default function DetailRow({ label, help, children }: React.PropsWithChildren<{ label: string; help?: React.ReactNode }>) {
  return (
    <Grid templateColumns={{ base: 'minmax(0, 1fr)', lg: '336px minmax(0, 1fr)' }} alignItems="center" py={ 2 } rowGap={ 1 }>
      <Flex as="dt" align="center" color="text.muted" gap={ 2 } pr={ 3 }>
        { help && (
          <Tooltip content={ help }>
            <chakra.button
              type="button"
              data-compact
              aria-label={ `About ${ label }` }
              rounded="full"
              borderWidth="1px"
              borderColor="currentColor"
              boxSize="16px"
              flexShrink={ 0 }
              fontSize="11px"
              lineHeight="14px"
            >?</chakra.button>
          </Tooltip>
        ) }
        { label }:
      </Flex>
      <Box as="dd" minW={ 0 }>{ children }</Box>
    </Grid>
  );
}
