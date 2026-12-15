// Pass the receipt status and optionally override its visible label.
import React from 'react';

import { Badge } from 'toolkit/chakra/badge';
import IconSvg from 'ui/shared/IconSvg';

export default function StatusPill({ status, children }: React.PropsWithChildren<{ status: 'success' | 'failure' }>) {
  const success = status === 'success';
  const icon = <IconSvg name={ success ? 'status/success' : 'status/error' } boxSize={ 4 }/>;

  return (
    <Badge size="sm" colorPalette={ success ? 'green' : 'red' } startElement={ icon }>
      { children ?? (success ? 'Success' : 'Failure') }
    </Badge>
  );
}
