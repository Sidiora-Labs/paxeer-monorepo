// Supply the caption as label and the formatted value as children.
import { Box, Flex } from '@chakra-ui/react';
import React from 'react';

export default function SummaryItem({ label, children }: React.PropsWithChildren<{ label: React.ReactNode }>) {
  return (
    <Flex direction="column" justify="center" gap="2px" minH="60px">
      <Box fontSize="12px" color="text.muted" textTransform="uppercase">{ label }</Box>
      <Box fontSize="15px">{ children }</Box>
    </Flex>
  );
}
