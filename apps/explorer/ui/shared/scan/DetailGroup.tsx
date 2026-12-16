// Group related DetailRow entries. Adjacent groups share one rule.
import { Box } from '@chakra-ui/react';
import React from 'react';

export default function DetailGroup({ children }: React.PropsWithChildren) {
  return (
    <Box as="dl" css={{ '& + dl': { mt: 3, pt: 3, borderTopWidth: '1px', borderColor: 'hairline' } }}>
      { children }
    </Box>
  );
}
