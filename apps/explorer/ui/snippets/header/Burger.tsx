import { Center } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import React from 'react';

import { DrawerBody, DrawerContent, DrawerRoot, DrawerTrigger, DrawerCloseTrigger } from 'toolkit/chakra/drawer';
import { IconButton } from 'toolkit/chakra/icon-button';
import { useDisclosure } from 'toolkit/hooks/useDisclosure';
import IconSvg from 'ui/shared/IconSvg';
import NavigationMobile from 'ui/snippets/navigation/mobile/NavigationMobile';

interface Props {
  isMarketplaceAppPage?: boolean;
}

const Burger = ({ isMarketplaceAppPage }: Props) => {
  const { open, onClose, onOpenChange } = useDisclosure();
  const { events } = useRouter();

  React.useEffect(() => {
    if (!open || !events) return;
    events.on('routeChangeStart', onClose);
    return () => events.off('routeChangeStart', onClose);
  }, [ events, open, onClose ]);

  return (
    <DrawerRoot open={ open } onOpenChange={ onOpenChange } placement="top" trapFocus closeOnEscape>
      <DrawerTrigger>
        <IconButton boxSize="44px" mr="-3px" variant="plain" aria-label="Menu button">
          <Center as="span" boxSize="38px" borderWidth="1px" borderRadius="8px" borderColor="hairline">
            <IconSvg aria-hidden name="burger" boxSize={ 6 } color="text.primary"/>
          </Center>
        </IconButton>
      </DrawerTrigger>
      <DrawerContent
        aria-label="Navigation"
        bg="surface"
        mt="60px"
        w="full"
        maxW="none"
        maxH="calc(100dvh - 60px)"
        borderRadius={ 0 }
        backdrop={ false }
      >
        <DrawerCloseTrigger top={ 1 } insetEnd={ 4 }/>
        <DrawerBody px={ 4 } py={ 0 } overflowY="auto">
          <NavigationMobile onNavLinkClick={ onClose } isMarketplaceAppPage={ isMarketplaceAppPage }/>
        </DrawerBody>
      </DrawerContent>
    </DrawerRoot>
  );
};

export default Burger;
