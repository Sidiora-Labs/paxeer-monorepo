import { Text } from '@chakra-ui/react';
import React from 'react';

import { formatChange, priceChange } from './utils';

export default function PriceChange({ current, previous }: { current: string; previous?: string }) {
  const change = priceChange(current, previous);
  const text = change ? formatChange(change) : '—';
  let color = 'text.secondary';
  if (text.startsWith('+')) color = 'positive';
  if (text.startsWith('-')) color = 'negative';
  return <Text as="span" color={ color } fontVariantNumeric="tabular-nums">{ text }</Text>;
}
