import { chakra, Box, Center } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import React from 'react';

import { routeParams } from 'nextjs/routes';

import { useMultichainContext } from 'lib/contexts/multichain';
import ChainIcon from 'ui/shared/externalChains/ChainIcon';
import IconSvg from 'ui/shared/IconSvg';
import { DetailCard, TitleRow } from 'ui/shared/scan';

import { PageFilterInput } from './PageFilterInput';

type Props = {
  searchWidth?: string;
};

const BlockCountdownIndex = ({ searchWidth = 'var(--chakra-spacing-80)' }: Props) => {
  const router = useRouter();
  const multichainContext = useMultichainContext();

  const handleFormSubmit = React.useCallback((event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const formData = new FormData(event.currentTarget);
    const searchTerm = formData.get('search_term');
    if (typeof searchTerm === 'string' && searchTerm) {
      const url = routeParams({ pathname: '/block/countdown/[height]', query: { height: searchTerm } }, multichainContext);
      router.push(url, undefined, { shallow: true });
    }
  }, [ router, multichainContext ]);

  return (
    <>
      <TitleRow kind="Block countdown" icon={ <IconSvg name="hourglass" boxSize={ 6 }/> }/>
      <Box mt={ 4 }>
        <DetailCard>
          <Center flexDir="column" textAlign="center" py={ 8 }>
            <Box position="relative">
              <IconSvg
                name="block_countdown"
                color="icon.secondary"
                w={{ base: 'var(--chakra-spacing-40)', lg: 'calc(var(--chakra-spacing-1) * 60)' }}
                h="auto"
                aspectRatio={ 241 / 185 }
              />
              { multichainContext?.chain && (
                <ChainIcon
                  data={ multichainContext.chain }
                  position="absolute"
                  bottom={{ base: 'var(--chakra-spacing-3\\.75)', lg: 'var(--chakra-spacing-5)' }}
                  left={{ base: 'var(--chakra-spacing-24)', lg: 'var(--chakra-spacing-37\\.5)' }}
                  boxSize={{ lg: 'var(--chakra-spacing-15)' }}
                  bgColor="bg.primary"
                  borderRadius="full"
                />
              ) }
            </Box>
            <Box mt={ 2 } textWrap="balance">
              The estimated time for a block to be created and added to the blockchain.
            </Box>
            <chakra.form
              onSubmit={ handleFormSubmit }
              w={{ base: '100%', lg: searchWidth }}
              mt={{ base: 3, lg: 6 }}
            >
              <PageFilterInput
                placeholder="Search by block number"
                size="sm"
                type="number"
                name="search_term"
                inputProps={{ min: 0, step: 1, required: true }}
              />
            </chakra.form>
          </Center>
        </DetailCard>
      </Box>
    </>
  );
};

export default React.memo(BlockCountdownIndex);
