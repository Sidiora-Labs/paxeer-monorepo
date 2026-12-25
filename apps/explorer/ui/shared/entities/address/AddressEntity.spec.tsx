// @vitest-environment jsdom

import React from 'react';

import { ADDRESS_REGISTRY } from 'lib/address/registry';
import * as addressMock from 'mocks/address/address';
import { Provider } from 'toolkit/chakra/provider';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest/lib';

import AddressEntity from './AddressEntity';

// jsdom implements no CSS media queries, and the Chakra provider reads window.matchMedia on mount
const createMediaQueryList = (query: string): MediaQueryList => ({
  matches: false,
  media: query,
  onchange: null,
  addListener: () => undefined,
  removeListener: () => undefined,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  dispatchEvent: () => false,
});

// jsdom implements no layout observation, and the hash the row renders measures itself against its box
class ResizeObservation implements ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', { writable: true, value: createMediaQueryList });
  Object.defineProperty(window, 'ResizeObserver', { writable: true, value: ResizeObservation });
});

// the suite runs without vitest globals, so the testing library cannot register its own teardown
afterEach(cleanup);

describe('AddressEntity', () => {
  it('names the kind of entity the row carries', () => {
    const { container } = render(
      <Provider>
        <AddressEntity address={ addressMock.withoutName }/>
      </Provider>,
    );

    expect(container.querySelector('[data-entity-kind="address"]')).not.toBeNull();
  });

  it('leads to the address through its own anchor', () => {
    const { container } = render(
      <Provider>
        <AddressEntity address={ addressMock.withoutName }/>
      </Provider>,
    );

    expect(container.querySelector('[data-entity-link]')?.getAttribute('href')?.endsWith(`/address/${ addressMock.withoutName.hash }`)).toBe(true);
  });

  it('shows the whole hash when nothing is truncated', () => {
    const { container } = render(
      <Provider>
        <AddressEntity address={ addressMock.withoutName } truncation="none"/>
      </Provider>,
    );

    expect(container.querySelector('[data-entity-content]')?.textContent).toBe(addressMock.withoutName.hash);
  });

  it('shows the name of a named address through the same content hook', () => {
    const { container } = render(
      <Provider>
        <AddressEntity address={ addressMock.withName }/>
      </Provider>,
    );

    expect(container.querySelector('[data-entity-content]')?.textContent).toBe(addressMock.withName.name);
  });

  it('keeps a contract name ahead of the registry label', () => {
    const hash = '0xcD58a547A6Fe6C810c0F18053c946AAb0d5016FF';
    const { container } = render(
      <Provider>
        <AddressEntity address={{ ...addressMock.contract, hash, implementations: null, proxy_type: null }}/>
      </Provider>,
    );

    expect(container.querySelector('[data-entity-content]')?.textContent).toBe(addressMock.contract.name);
    expect(container.querySelector('img[src*="azbit-mark.svg"]')).toBeNull();
  });

  it('puts the label of our own product before the raw contract name', () => {
    const entry = ADDRESS_REGISTRY.find(item => item.kind === 'launchpad');
    const { container } = render(
      <Provider>
        <AddressEntity address={{ ...addressMock.contract, hash: entry?.address ?? '', name: 'PoolBeacon' }}/>
      </Provider>,
    );

    expect(container.querySelector('[data-entity-content]')?.textContent).toBe(entry?.name);
    expect(container.querySelector('img[src*="incipio-mark.png"]')).not.toBeNull();
  });

  it('draws the registry mark when the on-chain name is the registry name', () => {
    const { container } = render(
      <Provider>
        <AddressEntity address={{ hash: '0xcD58a547A6Fe6C810c0F18053c946AAb0d5016FF', name: 'Azbit Exchange Wallet', is_contract: false }}/>
      </Provider>,
    );

    expect(container.querySelector('img[src*="azbit-mark.svg"]')).not.toBeNull();
    expect(container.querySelector('[data-entity-content]')?.textContent).toBe('Azbit Exchange Wallet');
  });

  it('keeps a different address name with the registry icon', () => {
    const { container } = render(
      <Provider>
        <AddressEntity address={{ hash: '0xcD58a547A6Fe6C810c0F18053c946AAb0d5016FF', name: 'Private wallet', is_contract: false }}/>
      </Provider>,
    );

    expect(container.querySelector('img[src*="azbit-mark.svg"]')).not.toBeNull();
    expect(container.querySelector('[data-entity-content]')?.textContent).toBe('Private wallet');
  });

  it('closes the row with the copy control unless the caller drops it', () => {
    const { container, rerender } = render(
      <Provider>
        <AddressEntity address={ addressMock.withoutName }/>
      </Provider>,
    );

    expect(container.querySelector('[data-entity-kind="address"]')?.lastElementChild?.getAttribute('aria-label')).toBe('copy');

    rerender(
      <Provider>
        <AddressEntity address={ addressMock.withoutName } noCopy/>
      </Provider>,
    );

    expect(container.querySelector('[aria-label="copy"]')).toBeNull();
  });
});
