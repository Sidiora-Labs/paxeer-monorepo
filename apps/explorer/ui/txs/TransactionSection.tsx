import { Box } from '@chakra-ui/react';
import React from 'react';

export default function TransactionSection({ children }: React.PropsWithChildren) {
  return (
    <Box mt="32px" minW={ 0 } css={{
      '& [data-entity-tabs] > [role=tabpanel]': { pt: '12px' },
      '& [data-tab]': { flexShrink: 0, h: '30px', minH: '30px', px: '10px', fontSize: '12.5px', fontWeight: 'semibold', borderRadius: '8px' },
      '& [role=tablist]': { gap: '8px' },
      '& [data-scan-table-card] [data-body]': { overflowX: 'auto' },
      '& [data-scan-table-card] thead th': { height: '46px', fontSize: '12.5px', fontWeight: 'semibold', py: 0 },
      '& [data-scan-table-card] tbody td': { height: '48px', fontSize: '14.5px', py: 1, verticalAlign: 'middle' },
      '& [data-scan-table-card] th[aria-sort] button': { color: 'accent' },
      '& [data-scan-table-card] [data-scan-preview]': { minW: '28px', minH: '28px' },
      '& [data-scan-table-card] tr': { bg: 'bg.surface' },
      '& [data-scan-table-card] button[aria-label=copy] > svg': { opacity: 1 },
      '& [data-scan-table-card] [data-scan-method]': { fontSize: '12px', borderRadius: '6px' },
      '& [data-scan-pagination] button': { h: '30px', minH: '30px', minW: '30px', borderRadius: '6px', fontSize: '12.5px' },
    }}>
      { children }
    </Box>
  );
}
