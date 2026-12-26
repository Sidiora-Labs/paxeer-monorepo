import { Box, chakra } from '@chakra-ui/react';
import React from 'react';

import IconSvg from './IconSvg';
import { cardSurface, ScanCardContext } from './scan/context';
import EmptyState from './scan/EmptyState';

const DataFetchAlert = ({ className, description = 'Try refreshing the page or come back later.' }: { className?: string; description?: string }) => {
  const nested = React.useContext(ScanCardContext);

  return (
    <Box role="alert" className={ className } { ...(!nested && cardSurface) }>
      <EmptyState
        icon={ <IconSvg name="status/error" color="negative" boxSize={ 7 }/> }
        title="Something went wrong."
        description={ description }
      />
    </Box>
  );
};

export default chakra(DataFetchAlert);
