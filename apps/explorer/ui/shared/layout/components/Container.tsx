import { Box, chakra } from '@chakra-ui/react';
import React from 'react';

interface Props {
  children: React.ReactNode;
  className?: string;
  onSubmit?: React.FormEventHandler<HTMLDivElement>;
}

const Container = ({ children, className, onSubmit }: Props) => {
  return (
    <Box
      className={ className }
      onSubmit={ onSubmit }
      width="100%"
      minWidth={ 0 }
      m="0 auto"
      bgColor="canvas"
      containerType="inline-size"
    >
      { children }
    </Box>
  );
};

export default React.memo(chakra(Container));
