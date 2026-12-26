import React from 'react';

import { test, expect } from 'playwright/lib';

import type { PropsDumb } from './ContractMethodResultWalletClient';
import { ContractMethodResultWalletClientDumb } from './ContractMethodResultWalletClient';

test('loading', async({ render }) => {
  const props = {
    txInfo: {
      status: 'pending' as const,
      error: null,
    } as PropsDumb['txInfo'],
    data: {
      hash: '0x363574E6C5C71c343d7348093D84320c76d5Dd29' as `0x${ string }`,
    },
    onSettle: () => {},
  };

  const component = await render(<ContractMethodResultWalletClientDumb { ...props }/>);
  await expect(component).toHaveScreenshot();
});

test('success', async({ render }) => {
  const props = {
    txInfo: {
      status: 'success' as const,
      data: { status: 'success', transactionHash: '0x363574E6C5C71c343d7348093D84320c76d5Dd29' },
      error: null,
    } as PropsDumb['txInfo'],
    data: {
      hash: '0x363574E6C5C71c343d7348093D84320c76d5Dd29' as `0x${ string }`,
    },
    onSettle: () => {},
  };

  const component = await render(<ContractMethodResultWalletClientDumb { ...props }/>);
  await expect(component).toHaveScreenshot();
});

test('unconfirmed +@mobile', async({ render }) => {
  const hash = '0x363574E6C5C71c343d7348093D84320c76d5Dd29';
  const props: PropsDumb = {
    txInfo: { status: 'error', error: new Error('Receipt unavailable.'), refetch: () => {} },
    data: { hash },
    onSettle: () => {},
  };

  const component = await render(<ContractMethodResultWalletClientDumb { ...props }/>);
  await expect(component.getByText('Transaction is not confirmed yet.')).toBeVisible();
  await expect(component.getByRole('link')).toHaveAttribute('href', `/tx/${ hash }`);
  await expect(component.getByRole('button', { name: 'Check again' })).toBeVisible();
});

test('error in result', async({ render }) => {
  const props = {
    txInfo: {
      status: 'idle' as const,
      error: null,
    } as unknown as PropsDumb['txInfo'],
    data: {
      message: 'wallet is not connected',
    } as Error,
    onSettle: () => {},
  };

  const component = await render(<ContractMethodResultWalletClientDumb { ...props }/>);
  await expect(component).toHaveScreenshot();
});
