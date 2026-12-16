// Compose a detail panel from DetailGroup sections.
import { Card } from '@chakra-ui/react';
import React from 'react';

import { ScanCardContext } from './context';

export default function DetailCard({ children }: React.PropsWithChildren) {
  return (
    <Card.Root p={ 4 } fontSize="14.5px">
      <ScanCardContext.Provider value>{ children }</ScanCardContext.Provider>
    </Card.Root>
  );
}
