/* eslint-disable consistent-default-export-name/default-export-match-filename */
import React from 'react';

import type { Props } from './types';

import AppErrorBoundary from 'ui/shared/AppError/AppErrorBoundary';
import HeaderAlert from 'ui/snippets/header/HeaderAlert';

import * as Layout from './components';

const LayoutDefault = ({ children, renderSearchBar }: Props & { renderSearchBar?: () => React.ReactNode }) => {
  return (
    <Layout.Root content={ children }>
      <Layout.Container>
        <Layout.NavBar renderSearchBar={ renderSearchBar }/>
        <Layout.MainArea>
          <Layout.MainColumn>
            <HeaderAlert/>
            <AppErrorBoundary>
              <Layout.Content>
                { children }
              </Layout.Content>
            </AppErrorBoundary>
          </Layout.MainColumn>
        </Layout.MainArea>
        <Layout.Footer/>
      </Layout.Container>
    </Layout.Root>
  );
};

export default LayoutDefault;
