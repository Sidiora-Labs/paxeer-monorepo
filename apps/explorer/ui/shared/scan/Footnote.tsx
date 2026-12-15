// Pass one sentence describing the list beneath its card.
import { Flex, chakra } from '@chakra-ui/react';
import React from 'react';

export default function Footnote({ children }: React.PropsWithChildren) {
  return (
    <Flex as="aside" align="flex-start" gap={ 2 } fontSize="12.5px" color="text.muted">
      <chakra.svg aria-hidden boxSize="16px" mt="2px" flexShrink={ 0 } viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path strokeLinecap="round" d="M8 17h4M7 14c0-3-3-3-3-7a6 6 0 1 1 12 0c0 4-3 4-3 7zM10 14V9m-2-2 2 2 2-2"/>
      </chakra.svg>
      { children }
    </Flex>
  );
}
