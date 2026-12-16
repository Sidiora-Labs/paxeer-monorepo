// Use in place of table rows with a short explanation and an optional custom icon.
import { Box, Center, Flex } from '@chakra-ui/react';
import React from 'react';

import IconSvg from 'ui/shared/IconSvg';

interface Props {
  title?: React.ReactNode;
  description: React.ReactNode;
  icon?: React.ReactNode;
}

export default function EmptyState({ title = 'There are no matching entries', description, icon }: Props) {
  return (
    <Flex direction="column" minH="340px" justify="center" align="center" p={ 4 } textAlign="center" gap={ 2 }>
      <Center boxSize="64px" rounded="full" bg="accent.soft" color="accent" mb={ 2 }>
        { icon ?? <IconSvg name="search" boxSize={ 7 }/> }
      </Center>
      <Box fontSize="18px" lineHeight="24px">{ title }</Box>
      <Box fontSize="14px" color="text.muted">{ description }</Box>
    </Flex>
  );
}
