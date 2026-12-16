import { Box, Text } from '@chakra-ui/react';
import React from 'react';

import { Skeleton } from 'toolkit/chakra/skeleton';
import { Hint } from 'toolkit/components/Hint/Hint';
import { cardSurface, ScanCardContext } from 'ui/shared/scan/context';

interface Props {
  label: string;
  children: React.ReactNode;
  hint?: string;
  isLoading?: boolean;
}

const StatTile = ({ label, children, isLoading, hint }: Props) => {
  const nested = React.useContext(ScanCardContext);
  return (
    <Box { ...(!nested && { ...cardSurface, p: 4, minH: '82px' }) } minW={ 0 } data-stat-tile={ label }>
      <Text fontSize="12px" lineHeight="18px" color="text.muted" textTransform="uppercase" mb={ 1 } display="flex" alignItems="center" gap={ 2 }>
        { label }
        { hint && <Hint inline label={ hint } isLoading={ isLoading }/> }
      </Text>
      <Skeleton loading={ isLoading } fontSize="18px" lineHeight="24px" fontVariantNumeric="tabular-nums" data-stat-value>
        { children }
      </Skeleton>
    </Box>
  );
};

export default StatTile;
