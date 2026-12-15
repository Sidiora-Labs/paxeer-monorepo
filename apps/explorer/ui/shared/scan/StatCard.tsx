// Place a formatted figure and its short label in a list's stat grid.
import { Box, Card } from '@chakra-ui/react';
import React from 'react';

export default function StatCard({ label, value }: { label: React.ReactNode; value: React.ReactNode }) {
  return (
    <Card.Root minH="82px" p={ 4 } justifyContent="center" gap={ 1 }>
      <Box fontSize="12px" lineHeight="18px" color="text.muted" textTransform="uppercase">{ label }</Box>
      <Box fontSize="18px" lineHeight="24px" fontVariantNumeric="tabular-nums">{ value }</Box>
    </Card.Root>
  );
}
