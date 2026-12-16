// Pass pills as children and small action buttons in actions.
import { Flex } from '@chakra-ui/react';
import React from 'react';

export default function ChipsRow({ children, actions }: React.PropsWithChildren<{ actions?: React.ReactNode }>) {
  return (
    <Flex align="center" wrap="wrap" gap={ 2 }>
      <Flex align="center" wrap="wrap" gap={ 2 } minW={ 0 }>{ children }</Flex>
      { actions && <Flex align="center" wrap="wrap" gap={ 2 } ml="auto">{ actions }</Flex> }
    </Flex>
  );
}
