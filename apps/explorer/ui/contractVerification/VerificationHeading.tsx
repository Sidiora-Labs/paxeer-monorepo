import { Box } from '@chakra-ui/react';
import React from 'react';

const VerificationHeading = ({ children }: React.PropsWithChildren) => (
  <Box as="h3" fontSize="15px" fontWeight="semibold" _notFirst={{ mt: 1, pt: 4, borderTopWidth: '1px', borderColor: 'hairline' }}>
    { children }
  </Box>
);

export default VerificationHeading;
