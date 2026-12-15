// Place SummaryItem children under a title, one card per summary column.
import { Box, Card } from '@chakra-ui/react';
import React from 'react';

export default function SummaryCard({ title, children }: React.PropsWithChildren<{ title: React.ReactNode }>) {
  return (
    <Card.Root p={ 4 }>
      <Box as="h2" fontSize="15px" fontWeight="semibold" mb={ 2 }>{ title }</Box>
      { children }
    </Card.Root>
  );
}
