import { Box, Flex } from '@chakra-ui/react';
import React from 'react';

import type { Route } from 'nextjs-routes';
import { route } from 'nextjs-routes';

import { Link } from 'toolkit/chakra/link';
import IconSvg from 'ui/shared/IconSvg';

import { homeCard } from './homeStyles';

interface Props {
  title: string;
  href: Route;
  actions?: React.ReactNode;
  note?: React.ReactNode;
  stackNoteOnMobile?: boolean;
  children: React.ReactNode;
}

const HomeTableSection = ({ title, href, actions, note, stackNoteOnMobile, children }: Props) => {
  const id = React.useId();
  const label = `View all ${ title.replace('Latest ', '').toLowerCase() }`;
  return (
    <Box as="section" aria-labelledby={ id } data-scan-table-card data-home-table { ...homeCard } overflow="clip"
      css={{ '& a, & button': { _motionReduce: { transitionProperty: 'none' } } }}>
      <Flex data-header alignItems="center" justifyContent="space-between" flexWrap="wrap" columnGap={ 2 } px={ 4 }
        minH="62px" py={ stackNoteOnMobile ? { base: 3, md: 0 } : undefined } borderBottomWidth="1px" borderColor="border.divider">
        <Flex alignItems="center" gap={ 2 }>
          <Box as="h2" id={ id } data-title fontSize="15.5px" fontWeight="semibold">{ title }</Box>
          { actions }
        </Flex>
        { note && (
          <Box data-note minH={ stackNoteOnMobile ? { base: '40px', md: 'auto' } : undefined }
            flexBasis={ stackNoteOnMobile ? { base: '100%', md: 'auto' } : undefined } fontSize="12px" color="text.muted"
            css={{ '& .chakra-alert__description': { alignItems: 'center', flexWrap: 'nowrap' } }}>
            { note }
          </Box>
        ) }
      </Flex>
      <Box data-body maxW="100%" css={{ containerType: 'inline-size' }}>{ children }</Box>
      <Link data-footer href={ route(href) } aria-label={ label } display="flex" alignItems="center" justifyContent="center"
        gap={ 2 } h="50px" fontSize="12.5px" textTransform="uppercase" bg="bg.raised" borderTopWidth="1px" borderColor="border.divider">
        { label }<IconSvg name="arrows/east" boxSize={ 4 }/>
      </Link>
    </Box>
  );
};

export default HomeTableSection;
