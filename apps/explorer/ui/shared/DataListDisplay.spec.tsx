// @vitest-environment jsdom

import React from 'react';

import { CollapsibleDetails } from 'toolkit/chakra/collapsible';
import { render } from 'ui/shared/layout/testWrapper';
import { expect, it, vi } from 'vitest';
import { fireEvent } from 'vitest/lib';

import ActionBar from './ActionBar';
import DataListDisplay from './DataListDisplay';
import * as DetailedInfo from './DetailedInfo/DetailedInfo';
import Pagination from './pagination/Pagination';
import DetailCard from './scan/DetailCard';
import SummaryCard from './scan/SummaryCard';
import TableCard from './scan/TableCard';
import StatsWidget from './stats/StatsWidget';

const list = <DataListDisplay isError={ false } itemsNum={ 1 }>Record</DataListDisplay>;

it('lets each scan card own the only surface', () => {
  const { container } = render(
    <>
      <TableCard summary="Records">{ list }</TableCard>
      <DetailCard>
        <DetailedInfo.Container>
          <DetailedInfo.ItemLabel>Name</DetailedInfo.ItemLabel>
          <DetailedInfo.ItemValue>{ list }</DetailedInfo.ItemValue>
        </DetailedInfo.Container>
      </DetailCard>
      <SummaryCard title="Overview">
        <StatsWidget label="Records" value="1"/>
        { list }
      </SummaryCard>
    </>,
  );
  expect(container.querySelectorAll('[data-list-card]')).toHaveLength(0);
  expect(container.querySelectorAll('[data-scan-table-card]')).toHaveLength(1);
  expect(container.querySelectorAll('[data-detailed-info]')).toHaveLength(1);
  expect(container.querySelectorAll('[data-value]')).toHaveLength(1);
});

it('retains one card through data, empty and failed states', () => {
  const { container, rerender } = render(list);
  const card = container.querySelector('[data-list-card]');
  expect(card?.textContent).toContain('Record');
  rerender(<DataListDisplay isError={ false } itemsNum={ 0 } emptyText="No records">Record</DataListDisplay>);
  expect(card?.textContent).toContain('No records');
  rerender(<DataListDisplay isError>Record</DataListDisplay>);
  expect(card?.querySelector('[role="alert"]')?.textContent).toContain('Something went wrong');
  expect(card?.textContent).not.toContain('Record');
});

it('uses the same cursor callbacks at both ends of a legacy list', () => {
  const next = vi.fn();
  const actions = (
    <ActionBar>
      <Pagination page={ 1 } isVisible hasPages hasNextPage isLoading={ false } canGoBackwards={ false }
        resetPage={ vi.fn() } onPrevPageClick={ vi.fn() } onNextPageClick={ next } showRows={ <span>Rows</span> }/>
    </ActionBar>
  );
  const { container } = render(<DataListDisplay isError={ false } itemsNum={ 1 } actionBar={ actions }>Record</DataListDisplay>);
  const buttons = container.querySelectorAll('[data-control="next"]');
  expect(buttons).toHaveLength(2);
  buttons.forEach(button => fireEvent.click(button));
  expect(next).toHaveBeenCalledTimes(2);
  expect(container.querySelector('[data-footer]')?.textContent).toContain('Rows');
});

it('opens the remaining detail rows in place', () => {
  const { getByText, queryByText } = render(
    <DetailedInfo.Container>
      <DetailedInfo.ItemLabel>Name</DetailedInfo.ItemLabel>
      <DetailedInfo.ItemValue>Example</DetailedInfo.ItemValue>
      <CollapsibleDetails noScroll>
        <DetailedInfo.ItemLabel>Nonce</DetailedInfo.ItemLabel>
        <DetailedInfo.ItemValue>123</DetailedInfo.ItemValue>
      </CollapsibleDetails>
    </DetailedInfo.Container>,
  );
  expect(queryByText('Nonce')).toBeNull();
  fireEvent.click(getByText('+ Click to show more'));
  expect(getByText('Nonce')).toBeTruthy();
  fireEvent.click(getByText('- Click to show less'));
  expect(queryByText('Nonce')).toBeNull();
});
