// Compose a detail panel from DetailGroup sections.
import { Card } from '@chakra-ui/react';
import React from 'react';

export default function DetailCard({ children }: React.PropsWithChildren) {
  return <Card.Root p={ 4 } fontSize="14.5px">{ children }</Card.Root>;
}
