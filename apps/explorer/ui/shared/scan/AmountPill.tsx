// Pass the amount with its currency symbol as children.
import React from 'react';

import { Badge } from 'toolkit/chakra/badge';

export default function AmountPill({ children }: React.PropsWithChildren) {
  return <Badge size="sm" fontSize="11.5px" fontWeight="bold" bg="surface">{ children }</Badge>;
}
