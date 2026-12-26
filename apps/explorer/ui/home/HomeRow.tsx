import { Center, Grid } from '@chakra-ui/react';
import React from 'react';

import { Skeleton } from 'toolkit/chakra/skeleton';
import IconSvg from 'ui/shared/IconSvg';

interface Props {
  block?: number;
  transaction?: string;
  isLoading?: boolean;
  children: React.ReactNode;
}

export const HomeEmpty = ({ children }: { children: React.ReactNode }) => (
  <Center h="486px" color="text.muted" role="status">{ children }</Center>
);

const HomeRow = ({ block, transaction, isLoading, children }: Props) => (
  <Grid
    data-latest-block={ block }
    data-latest-tx={ transaction }
    data-wrap-row
    alignItems="center"
    columnGap="12px"
    rowGap="6px"
    px="16px"
    py="7px"
    minH="81px"
    fontSize="14px"
    lineHeight="21px"
    templateColumns={ transaction ? '48px minmax(0, 1fr) max-content' : '48px minmax(0, 1fr) fit-content(40%)' }
    templateAreas={ transaction ? '"tile primary primary" "details details value"' : '"tile primary value" ". details details"' }
    _notLast={{ borderBottomWidth: '1px', borderColor: 'border.divider' }}
    css={{
      '@container (min-width: 560px)': {
        paddingBlock: '3px',
        gridTemplateColumns: transaction ?
          '48px minmax(182px, 27%) minmax(0, 1fr) max-content' :
          '48px minmax(182px, 27%) minmax(0, 1fr) fit-content(26%)',
        gridTemplateAreas: '"tile primary details value"',
      },
      '& > *': { minWidth: 0 },
    }}
  >
    <Skeleton loading={ isLoading } gridArea="tile" borderRadius="8px">
      <Center boxSize="48px" bg="bg.raised" borderRadius="8px">
        <IconSvg name={ block != null ? 'block' : 'txn_batches' } boxSize="24px" color="icon.secondary"/>
      </Center>
    </Skeleton>
    { children }
  </Grid>
);

export default HomeRow;
