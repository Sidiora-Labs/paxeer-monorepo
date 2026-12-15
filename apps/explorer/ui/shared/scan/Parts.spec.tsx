// @vitest-environment jsdom
import React from 'react';

import { Provider } from 'toolkit/chakra/provider';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from 'vitest/lib';

import {
  AddressCell, AmountPill, ChipsRow, DetailCard, DetailGroup, DetailRow, DirectionChip, EmptyState, ExpandCard,
  Footnote, HashCell, StatCard, StatusPill, SummaryCard, SummaryItem, TableCard, TitleRow,
} from './index';

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', { writable: true, value: () => ({
    matches: false,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }) });
});

afterEach(cleanup);

it('TitleRow retains the subject, actions and a disabled boundary in navigation order', () => {
  const next = vi.fn();
  const view = render(
    <Provider>
      <TitleRow kind="Block" subject="#125" icon="Cube" actions={ <button>Copy</button> } onNext={ next }/>
    </Provider>,
  );

  expect(view.getByRole('heading').textContent).toBe('Block');
  expect(view.getByText('#125')).toBeDefined();
  const buttons = view.getAllByRole('button');
  expect(buttons[0].textContent).toBe('Copy');
  expect(buttons[1].hasAttribute('disabled')).toBe(true);
  fireEvent.click(buttons[2]);
  expect(next).toHaveBeenCalledTimes(1);
});

it('ChipsRow places actions after the pills', () => {
  const view = render(<Provider><ChipsRow actions={ <button>Watch</button> }>ERC-20</ChipsRow></Provider>);

  expect(view.container.textContent).toContain('ERC-20Watch');
});

it('SummaryCard retains ordered SummaryItem labels and zero values', () => {
  const view = render(
    <Provider>
      <SummaryCard title="Overview">
        <SummaryItem label="Balance">0</SummaryItem>
        <SummaryItem label="Value">$0</SummaryItem>
      </SummaryCard>
    </Provider>,
  );

  expect(view.container.textContent).toContain('OverviewBalance0Value$0');
});

it('StatCard accepts formatted value components', () => {
  const view = render(<Provider><StatCard label="Transactions" value={ <strong>1,250</strong> }/></Provider>);

  expect(view.container.textContent).toContain('Transactions1,250');
});

it('DetailCard preserves separate DetailGroup lists and DetailRow help and values', () => {
  const view = render(
    <Provider>
      <DetailCard>
        <DetailGroup><DetailRow label="Gas" help="Used">250</DetailRow></DetailGroup>
        <DetailGroup><DetailRow label="Fee">0</DetailRow></DetailGroup>
      </DetailCard>
    </Provider>,
  );

  expect(view.container.querySelectorAll('dl')).toHaveLength(2);
  expect(view.getByRole('button', { name: 'About Gas' }).getAttribute('type')).toBe('button');
  expect(view.container.querySelector('dt')?.textContent).toContain('Gas:');
  expect(view.getAllByRole('definition').map(item => item.textContent)).toEqual([ '250', '0' ]);
});

it('ExpandCard toggles the supplied content in place', () => {
  const view = render(<Provider><ExpandCard>Nonce</ExpandCard></Provider>);
  const toggle = view.getByRole('button', { name: '+ Click to show more' });

  expect(view.queryByText('Nonce')).toBeNull();
  fireEvent.click(toggle);
  expect(view.getByText('Nonce')).toBeDefined();
  fireEvent.click(toggle);
  expect(view.queryByText('Nonce')).toBeNull();
});

it('TableCard shares pagination between the two bars and exposes the page size', () => {
  const next = vi.fn();
  const pagination = {
    page: 1, pageCount: 8, isVisible: true, isLoading: false, canGoBackwards: false, hasNextPage: true, hasPages: true,
    onNextPageClick: next, onPrevPageClick: vi.fn(), resetPage: vi.fn(),
  };
  const view = render(
    <Provider>
      <TableCard summary="200 entries" pagination={ pagination } actions={ <button>Filter</button> } pageSize={{ value: 25, onValueChange: vi.fn() }}>
        Rows
      </TableCard>
    </Provider>,
  );

  expect(view.container.querySelector('[data-body]')?.textContent).toBe('Rows');
  expect(view.getByText('Records')).toBeDefined();
  expect(view.getByRole('button', { name: 'More actions' })).toBeDefined();
  const buttons = view.getAllByRole('button', { name: 'Next page' });
  buttons.forEach(button => fireEvent.click(button));
  expect(next).toHaveBeenCalledTimes(2);
});

it('EmptyState explains the absence of rows and Footnote supplies context below', () => {
  const view = render(
    <Provider>
      <EmptyState description="Clear the filter"/>
      <Footnote>Transfers on Paxeer</Footnote>
    </Provider>,
  );

  expect(view.getByText('There are no matching entries')).toBeDefined();
  expect(view.getByText('Clear the filter')).toBeDefined();
  expect(view.getByRole('complementary').textContent).toBe('Transfers on Paxeer');
});

it.each([ 'address', 'tx' ])('AddressCell and HashCell keep the full %s destination and a copy action', (kind) => {
  const hash = '0x' + 'a'.repeat(kind === 'tx' ? 64 : 40);
  const view = render(<Provider>{ kind === 'tx' ? <HashCell hash={ hash }/> : <AddressCell address={{ hash }}/> }</Provider>);
  const link = view.getByRole('link');

  expect(link.getAttribute('href')).toContain(`/${ kind }/${ hash }`);
  expect(link.textContent?.length).toBeLessThan(hash.length);
  expect(view.getByRole('button', { name: 'copy' })).toBeDefined();
});

it.each([ 'incoming', 'outgoing', 'neutral' ] as const)('DirectionChip labels the %s arrow', (direction) => {
  const view = render(<Provider><DirectionChip direction={ direction }/></Provider>);

  expect(view.getByRole('img', { name: direction }).querySelector('use')?.getAttribute('href')).toContain('#arrows/east');
});

it('AmountPill keeps the unit with the amount', () => {
  const view = render(<Provider><AmountPill>0 PAX</AmountPill></Provider>);

  expect(view.getByText('0 PAX')).toBeDefined();
});

it.each([ 'success', 'failure' ] as const)('StatusPill renders an icon and text for %s', (status) => {
  const view = render(<Provider><StatusPill status={ status }/></Provider>);

  expect(view.getByText(new RegExp(status, 'i'))).toBeDefined();
  expect(view.container.querySelector('use')?.getAttribute('href')).toContain(status === 'success' ? '#status/success' : '#status/error');
});
