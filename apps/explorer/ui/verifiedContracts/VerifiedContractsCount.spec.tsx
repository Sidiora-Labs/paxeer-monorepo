// @vitest-environment jsdom

import { Table } from '@chakra-ui/react';
import React from 'react';

import { contract1 } from 'mocks/contracts';
import { render } from 'ui/shared/layout/testWrapper';
import { expect, it, vi } from 'vitest';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

import VerifiedContractsListItem from './VerifiedContractsListItem';
import VerifiedContractsTableItem from './VerifiedContractsTableItem';

it.each([ null, 0, 1234 ])('shows the reported transaction count for %s in both layouts', (count) => {
  const data = { ...contract1, transactions_count: count };
  const expected = count === null ? '—' : count.toLocaleString();
  const { container, getByText } = render(
    <>
      <Table.Root><tbody><VerifiedContractsTableItem data={ data }/></tbody></Table.Root>
      <VerifiedContractsListItem data={ data }/>
    </>,
  );

  expect(container.querySelector('td:nth-child(3)')?.textContent).toBe(expected);
  expect(getByText('Txs count').nextElementSibling?.textContent).toBe(expected);
});
