// Supply a summary, optional actions, pagination and page-size props. Pass a table or EmptyState as children.
import { chakra, Flex } from '@chakra-ui/react';
import React from 'react';

import { IconButton } from 'toolkit/chakra/icon-button';
import { PopoverBody, PopoverContent, PopoverRoot, PopoverTrigger } from 'toolkit/chakra/popover';
import IconSvg from 'ui/shared/IconSvg';

import { ScanCardContext } from './context';
import ScanPagination, { type ScanPaginationProps } from './ScanPagination';
import ScanShowRows, { type ScanShowRowsProps } from './ScanShowRows';
import ScanTableCard from './ScanTableCard';

const Card = chakra(ScanTableCard);

export interface TableCardProps {
  summary: React.ReactNode;
  historical?: boolean;
  note?: React.ReactNode;
  actions?: React.ReactNode;
  pagination?: ScanPaginationProps;
  pageSize?: ScanShowRowsProps;
  children: React.ReactNode;
}

export default function TableCard({ summary, historical, note, actions, pagination, pageSize, children }: TableCardProps) {
  const controls = actions && (
    <>
      <Flex hideBelow="md" gap={ 2 }>{ actions }</Flex>
      <PopoverRoot positioning={{ placement: 'bottom-end' }}>
        <PopoverTrigger>
          <IconButton data-compact hideFrom="md" variant="scan_control" aria-label="More actions" boxSize="30px">
            <IconSvg name="dots" boxSize={ 4 }/>
          </IconButton>
        </PopoverTrigger>
        <PopoverContent w="fit-content">
          <PopoverBody display="flex" flexDir="column" gap={ 2 }>{ actions }</PopoverBody>
        </PopoverContent>
      </PopoverRoot>
    </>
  );

  return (
    <ScanCardContext.Provider value>
      <Card
        css={{ '& [role=region] thead, & [role=region] thead tr, & [role=region] thead tr > th': { bg: 'bg.surface' } }}
        title={ summary }
        historical={ historical }
        note={ note }
        actions={ controls }
        pagination={ pagination?.isVisible && <ScanPagination { ...pagination }/> }
        showRows={ pageSize && <ScanShowRows label="Show:" suffix="Records" { ...pageSize }/> }
      >
        { children }
      </Card>
    </ScanCardContext.Provider>
  );
}
