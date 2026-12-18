import { Box, Flex } from '@chakra-ui/react';
import React from 'react';

import config from 'configs/app';
import SearchBar from 'ui/snippets/searchBar/SearchBarDesktop';

export const BACKGROUND_DEFAULT = 'theme.canvas._dark';

const HeroBanner = () => (
  <Flex
    as="section"
    data-label="hero"
    position="relative"
    direction="column"
    align="center"
    justify="center"
    gap={{ base: 4, lg: 6 }}
    h={{ base: '200px', lg: '264px' }}
  >
    <Box
      position="absolute"
      insetBlock={ 0 }
      left="50%"
      transform="translateX(-50%)"
      w="100cqw"
      bg={ BACKGROUND_DEFAULT }
      overflow="hidden"
      pointerEvents="none"
      aria-hidden
    >
      <Box
        position="absolute"
        inset={ 0 }
        opacity={ 0.28 }
        color="accent"
        backgroundImage="radial-gradient(ellipse at 85% 140%, currentColor, transparent 64%), radial-gradient(ellipse at 0% 0%, currentColor, transparent 52%)"
      />
      <Box
        position="absolute"
        inset={ 0 }
        color="accent"
        opacity={ 0.22 }
        backgroundSize="32px 32px"
        backgroundImage="radial-gradient(circle, currentColor 1px, transparent 1.5px)"
        maskImage="linear-gradient(to right, currentColor, transparent 42%, transparent 58%, currentColor)"
      />
    </Box>
    <Box as="h1" position="relative" data-label="hero-title" fontSize="20px" fontWeight="semibold" color="theme.onAccent._light">
      Paxscan - { config.chain.name } Explorer
    </Box>
    <Box data-label="hero-search" w="100%" maxW="668px">
      <SearchBar isHeroBanner/>
    </Box>
  </Flex>
);

export default React.memo(HeroBanner);
