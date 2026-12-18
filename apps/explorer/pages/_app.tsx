import { Box } from '@chakra-ui/react';
import type { AppProps } from 'next/app';
import dynamic from 'next/dynamic';
import React from 'react';

import type { NextPageWithLayout } from 'nextjs/types';

import type { Route } from 'nextjs-routes';
import PageMetadata from 'nextjs/PageMetadata';

import { Provider as ChakraProvider } from 'toolkit/chakra/provider';
import InitialFrame from 'ui/shared/layout/InitialFrame';
import type { Draft } from 'ui/snippets/searchBar/SearchDraft';
import { SearchDraft } from 'ui/snippets/searchBar/SearchDraft';

import 'nextjs/global.css';

const ClientRuntime = dynamic(() => import('nextjs/ClientRuntime'), { ssr: false });

function MyApp(props: AppProps & { Component: NextPageWithLayout }) {
  const { router, pageProps } = props;
  const [ ready, setReady ] = React.useState(false);
  const draft = React.useRef<Draft | null>(null);

  return (
    <>
      <PageMetadata
        pathname={ router.pathname as Route['pathname'] }
        query={ router.pathname === '/search-results' ? router.query : pageProps.query }
        apiData={ pageProps.apiData }
      />
      <ChakraProvider>
        <SearchDraft.Provider value={ draft }>
          <Box data-layout-viewport minW="0" maxW="100%" overflowX="clip">
            { !ready && <InitialFrame pathname={ router.pathname } chartTitle={ router.pathname === '/stats/[id]' ? pageProps.apiData?.title : undefined }/> }
            <ClientRuntime { ...props } onReady={ setReady }/>
          </Box>
        </SearchDraft.Provider>
      </ChakraProvider>
    </>
  );
}

export default MyApp;
