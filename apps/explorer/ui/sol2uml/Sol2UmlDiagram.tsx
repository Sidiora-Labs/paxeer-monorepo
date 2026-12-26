import { chakra, Flex } from '@chakra-ui/react';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/router';
import React from 'react';

import type * as visualizer from '@blockscout/visualizer-types';
import type { SmartContract } from 'types/api/contract';

import type { ResourceError } from 'lib/api/resources';
import useApiQuery from 'lib/api/useApiQuery';
import throwOnAbsentParamError from 'lib/errors/throwOnAbsentParamError';
import useIsMobile from 'lib/hooks/useIsMobile';
import { Button } from 'toolkit/chakra/button';
import { DialogContent, DialogRoot } from 'toolkit/chakra/dialog';
import { Tooltip } from 'toolkit/chakra/tooltip';
import { ContentLoader } from 'toolkit/components/loaders/ContentLoader';
import { useDisclosure } from 'toolkit/hooks/useDisclosure';

import DiagramViewer from './DiagramViewer';

interface Props {
  addressHash: string;
}

function composeSources(contract: SmartContract | undefined): visualizer.VisualizeStorageRequest['sources'] {
  if (!contract) {
    return {};
  }
  const additionalSources = contract.additional_sources?.reduce<Record<string, string>>((result, item) => {
    result[item.file_path] = item.source_code;
    return result;
  }, {});

  return {
    [contract.file_path || 'index.sol']: contract.source_code || '',
    ...additionalSources,
  };
}

const Sol2UmlDiagram = ({ addressHash }: Props) => {
  const router = useRouter();
  const client = useQueryClient();
  const contractQuery = useApiQuery<'general:contract', ResourceError>('general:contract', {
    pathParams: { hash: addressHash },
    queryOptions: {
      enabled: Boolean(addressHash),
      refetchOnMount: false,
      retry: false,
    },
  });

  const umlQuery = useApiQuery('visualize:solidity_contract', {
    fetchParams: {
      method: 'POST',
      body: {
        sources: composeSources(contractQuery.data),
      },
    },
    queryOptions: {
      queryKey: [ 'solidity_contract', addressHash ],
      enabled: Boolean(contractQuery.data),
      refetchOnMount: false,
      retry: false,
    },
  });

  React.useEffect(() => {
    if (!umlQuery.isFetching) return;
    const timer = window.setTimeout(() => {
      void client.cancelQueries({ queryKey: [ 'solidity_contract', addressHash ], exact: true });
    }, 30_000);
    return () => window.clearTimeout(timer);
  }, [ client, addressHash, umlQuery.isFetching ]);

  const { refetch, isFetching } = contractQuery.isError ? contractQuery : umlQuery;
  const retry = React.useCallback(() => {
    void refetch();
  }, [ refetch ]);

  const isMobile = useIsMobile();
  const trigger = React.useRef<HTMLButtonElement>(null);
  const { open, onOpen, onClose } = useDisclosure();
  const openRef = React.useRef(open);
  const closingByHistory = React.useRef(false);
  openRef.current = open;

  const previousRestoration = React.useRef<ScrollRestoration | undefined>(undefined);
  const suspendRestoration = React.useCallback(() => {
    previousRestoration.current ??= window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
  }, []);
  const resumeRestoration = React.useCallback(() => {
    if (previousRestoration.current) window.history.scrollRestoration = previousRestoration.current;
    previousRestoration.current = undefined;
  }, []);

  React.useEffect(() => resumeRestoration, [ resumeRestoration ]);

  const openViewer = React.useCallback(() => {
    if (window.history.state?.diagramOpen !== true) {
      // Both entries show the same page, whose layout may change while the dialog is open.
      suspendRestoration();
      window.history.pushState({ ...window.history.state, diagramOpen: true }, '');
    }
    onOpen();
  }, [ onOpen, suspendRestoration ]);

  React.useEffect(() => {
    const pageUrl = window.location.href;
    // A client-side navigation can register the router's listener before ours.
    // Let the viewer consume its history entries without reloading page data.
    const isViewerTransition = () => window.location.href === pageUrl &&
      (openRef.current || window.history.state?.diagramOpen === true);
    router.beforePopState?.(() => !isViewerTransition());

    const handlePopState = (event: PopStateEvent) => {
      if (!isViewerTransition()) return;
      event.stopImmediatePropagation();
      closingByHistory.current = true;
      if (event.state?.diagramOpen === true) {
        suspendRestoration();
        onOpen();
      } else {
        onClose();
        window.requestAnimationFrame(() => {
          if (openRef.current) return;
          resumeRestoration();
          trigger.current?.focus({ preventScroll: true });
        });
      }
      window.setTimeout(() => {
        closingByHistory.current = false;
      }, 0);
    };
    window.addEventListener('popstate', handlePopState, true);
    return () => {
      window.removeEventListener('popstate', handlePopState, true);
      router.beforePopState?.(() => true);
    };
  }, [ onClose, onOpen, resumeRestoration, router, suspendRestoration ]);

  const handleDialogChange = React.useCallback(({ open: nextOpen }: { open: boolean }) => {
    if (nextOpen) return;
    if (closingByHistory.current) return;
    if (window.history.state?.diagramOpen === true) {
      // Keep the dialog mounted until popstate restores the previous entry.
      closingByHistory.current = true;
      window.history.back();
      return;
    }
    onClose();
  }, [ onClose ]);

  const getTrigger = React.useCallback(() => trigger.current, []);

  throwOnAbsentParamError(addressHash);
  if (contractQuery.isError || umlQuery.isError || (contractQuery.isSuccess && umlQuery.fetchStatus === 'idle' && !umlQuery.data?.svg)) {
    return (
      <Flex role="alert" direction="column" align="center" gap={ 3 } py={ 8 }>
        <span>The diagram could not be loaded</span>
        <Button loading={ isFetching } onClick={ retry }>Try again</Button>
      </Flex>
    );
  }

  if (contractQuery.isPending || umlQuery.isPending) {
    return <ContentLoader width={ 800 } maxW="100%" aspectRatio="4 / 3"/>;
  }

  if (!umlQuery.data?.svg || !contractQuery.data) {
    return <span>No data for visualization</span>;
  }

  const imgUrl = `data:image/svg+xml;base64,${ umlQuery.data.svg }`;
  const alt = `Contract ${ contractQuery.data.name } UML diagram`;

  return (
    <DialogRoot
      size="full"
      motionPreset="none"
      open={ open }
      onOpenChange={ handleDialogChange }
      finalFocusEl={ getTrigger }
      lazyMount
      unmountOnExit
    >
      { /* Keep the same trigger mounted across breakpoints. */ }
      <Tooltip closeOnClick { ...(isMobile && { open: false }) } content="Click on image to zoom" positioning={{ placement: 'top' }}>
        <chakra.button
          type="button"
          ref={ trigger }
          aria-haspopup="dialog"
          onClick={ openViewer }
          maxW="100%"
          p={ 0 }
          bg="transparent"
          cursor="pointer"
          _focusVisible={{ outline: 'var(--chakra-border-widths-2) solid', outlineColor: 'focusRing', outlineOffset: 'var(--chakra-border-widths-2)' }}
        >
          <chakra.img
            src={ imgUrl }
            alt={ alt }
            width={ 800 }
            height={ 600 }
            loading="lazy"
            decoding="async"
            display="block"
            maxW="100%"
            h="auto"
            aspectRatio="4 / 3"
            objectFit="contain"
            filter={{ _light: 'invert(0)', _dark: 'invert(1)' }}
          />
        </chakra.button>
      </Tooltip>
      { /* The full-screen viewer covers the page. A fading backdrop would block the next click. */ }
      <DialogContent backdrop={ false } h="100dvh" p={{ base: 3, lg: 6 }}>
        <DiagramViewer src={ imgUrl } alt={ alt }/>
      </DialogContent>
    </DialogRoot>
  );
};

export default React.memo(Sol2UmlDiagram);
