import React from 'react';

import transferMethod from 'lib/token/transferMethod';
import { Tag } from 'toolkit/chakra/tag';

export interface ScanMethodChipProps {
  method: string;
  isLoading?: boolean;
  className?: string;
}

const ScanMethodChip = ({ method, isLoading, className }: ScanMethodChipProps) => {
  return (
    <Tag
      variant="outlined"
      loading={ isLoading }
      truncated
      maxW="100%"
      className={ className }
      data-scan-method={ method }
      title={ method }
    >
      { transferMethod(method) }
    </Tag>
  );
};

export default React.memo(ScanMethodChip);
