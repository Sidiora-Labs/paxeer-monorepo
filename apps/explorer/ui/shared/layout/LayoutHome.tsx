import { Box } from '@chakra-ui/react';
import React from 'react';

import type { Props } from './types';

import AppErrorBoundary from 'ui/shared/AppError/AppErrorBoundary';
import HeaderAlert from 'ui/snippets/header/HeaderAlert';

import * as Layout from './components';

const LayoutHome = ({ children }: Props) => {
  return (
    <Layout.Root content={ children }>
      <Layout.Container>
        <Layout.NavBar isHome/>
        <Layout.MainArea>
          <Layout.MainColumn paddingTop={ 0 }>
            <Box data-label="hero-band">
              <HeaderAlert mb={ 3 }/>
              <AppErrorBoundary>
                { children }
              </AppErrorBoundary>
            </Box>
          </Layout.MainColumn>
        </Layout.MainArea>
        <Layout.Footer/>
      </Layout.Container>
    </Layout.Root>
  );
};

export default LayoutHome;
