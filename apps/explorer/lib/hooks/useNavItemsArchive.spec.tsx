// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from 'next/app';
import PageLoader from 'next/dist/client/page-loader';
import { RouterContext } from 'next/dist/shared/lib/router-context.shared-runtime';
import Router from 'next/dist/shared/lib/router/router';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { expect, test, vi } from 'vitest';

vi.hoisted(() => {
  window.__envs = { ...window.__envs, NEXT_PUBLIC_PAXEER_X_ENABLED: 'true', NEXT_PUBLIC_INFERENCE_ENABLED: 'true' };
});

import useNavItems, { isGroupItem, isInternalItem } from './useNavItems';

test('navigation exposes inference and leaves retired archive routes out', async() => {
  const initialData = window.__NEXT_DATA__;
  const middlewareMatchers = Object.getOwnPropertyDescriptor(window, '__DEV_MIDDLEWARE_MATCHERS');
  window.__NEXT_DATA__ = { props: {}, page: '/', query: {}, buildId: 'navigation-archive' };
  Object.defineProperty(window, '__DEV_MIDDLEWARE_MATCHERS', { configurable: true, value: [] });

  try {
    for (const pathname of [ '/', '/paxeer-x/inference', '/blocks' ]) {
      const queryClient = new QueryClient();
      let navigation: ReturnType<typeof useNavItems> | undefined;

      function NavigationProbe() {
        navigation = useNavItems();
        return null;
      }

      const router = new Router(pathname, {}, pathname, {
        initialProps: { pageProps: {} },
        pageLoader: new PageLoader('navigation-archive', ''),
        App,
        Component: NavigationProbe,
        wrapApp: (WrappedApp) => (props: React.ComponentProps<typeof App>) => (
          <WrappedApp { ...props } router={ router }/>
        ),
        subscription: async(data, CurrentApp) => {
          renderToStaticMarkup(<CurrentApp { ...data.props } Component={ data.Component } router={ router }/>);
        },
        isFallback: false,
      });

      try {
        await router._initialMatchesMiddlewarePromise;
        renderToStaticMarkup(
          <QueryClientProvider client={ queryClient }>
            <RouterContext.Provider value={ router }>
              <NavigationProbe/>
            </RouterContext.Provider>
          </QueryClientProvider>,
        );

        if (!navigation) {
          throw new Error('Navigation hook did not render');
        }

        for (const items of [ navigation.mainNavItems, navigation.shellNavItems ]) {
          const group = items.find(item => item.text === 'Paxeer X');
          if (!group || !isGroupItem(group)) {
            throw new Error('Paxeer X must be a navigation group');
          }
          const children = group.subItems.flat();
          expect(children.map(item => item.text)).toEqual([ 'Inference', 'Chains' ]);
          expect(children.map(item => isInternalItem(item) && item.nextRoute)).toEqual([ { pathname: '/paxeer-x/inference' }, { pathname: '/chains' } ]);
          expect(group.isActive).toBe(pathname === '/paxeer-x/inference');
          expect(items.map(item => item.text)).not.toContain('Kernel archive');
        }
      } finally {
        window.removeEventListener('popstate', router.onPopState);
        queryClient.clear();
      }
    }
  } finally {
    window.__NEXT_DATA__ = initialData;
    if (middlewareMatchers) {
      Object.defineProperty(window, '__DEV_MIDDLEWARE_MATCHERS', middlewareMatchers);
    } else {
      Reflect.deleteProperty(window, '__DEV_MIDDLEWARE_MATCHERS');
    }
  }
});
