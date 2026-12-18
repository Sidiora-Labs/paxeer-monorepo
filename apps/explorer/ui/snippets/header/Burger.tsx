import { Box, Center } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import React from 'react';

import { CloseButton } from 'toolkit/chakra/close-button';
import { IconButton } from 'toolkit/chakra/icon-button';
import IconSvg from 'ui/shared/IconSvg';
import NavigationMobile from 'ui/snippets/navigation/mobile/NavigationMobile';

interface Props {
  isMarketplaceAppPage?: boolean;
}

const Burger = ({ isMarketplaceAppPage }: Props) => {
  const { events } = useRouter();
  const id = React.useId();
  const panel = React.useRef<HTMLDivElement>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [ fallbackOpen, setFallbackOpen ] = React.useState(false);

  const handleClick = React.useCallback(() => {
    if (!panel.current?.showPopover) setFallbackOpen(open => !open);
  }, []);

  const onClose = React.useCallback(() => {
    panel.current?.hidePopover?.();
    setFallbackOpen(false);
  }, []);

  React.useEffect(() => {
    events?.on('routeChangeStart', onClose);
    return () => events?.off('routeChangeStart', onClose);
  }, [ events, onClose ]);

  React.useEffect(() => {
    if (!fallbackOpen) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
        trigger.current?.focus();
      }
    };
    document.addEventListener('keydown', dismiss);
    return () => document.removeEventListener('keydown', dismiss);
  }, [ fallbackOpen, onClose ]);

  return (
    <>
      <IconButton
        ref={ trigger }
        boxSize="44px"
        mr="-3px"
        variant="plain"
        aria-label="Menu button"
        popoverTarget={ id }
        onClick={ handleClick }
      >
        <Center as="span" boxSize="38px" borderWidth="1px" borderRadius="8px" borderColor="hairline">
          <IconSvg aria-hidden name="burger" boxSize={ 6 } color="text.primary"/>
        </Center>
      </IconButton>
      <Box
        ref={ panel }
        id={ id }
        popover="auto"
        role="dialog"
        aria-label="Navigation"
        position="fixed"
        inset="60px 0 auto"
        m={ 0 }
        px={ 4 }
        bg="surface"
        color="text.primary"
        w="full"
        maxH="calc(100dvh - 60px)"
        overflowY="auto"
        zIndex="popover"
        css={{ '@supports not selector(:popover-open)': { display: fallbackOpen ? 'block' : 'none' } }}
      >
        <CloseButton position="absolute" top={ 1 } insetEnd={ 4 } popoverTarget={ id } popoverTargetAction="hide" onClick={ onClose }/>
        <NavigationMobile onNavLinkClick={ onClose } isMarketplaceAppPage={ isMarketplaceAppPage }/>
      </Box>
    </>
  );
};

export default Burger;
