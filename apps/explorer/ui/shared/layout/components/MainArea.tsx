import { Flex, chakra } from '@chakra-ui/react';
import React from 'react';

import { frameColumn } from '../utils';

interface Props {
  children: React.ReactNode;
  className?: string;
}

const MainArea = ({ children, className }: Props) => {
  return (
    <Flex
      className={ className }
      { ...frameColumn }
      minW={ 0 }
      minH="calc(100dvh - 56px)"
      alignItems="stretch"
    >
      { children }
    </Flex>
  );
};

export default React.memo(chakra(MainArea));
