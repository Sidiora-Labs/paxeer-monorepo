// @vitest-environment jsdom

import { fireEvent, screen, waitFor } from '@testing-library/react';
import React from 'react';

import { render } from 'ui/shared/layout/testWrapper';
import { expect, test, vi } from 'vitest';

import ContractMethodForm from './ContractMethodForm';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

test('denied clipboard access reports the error without calling the contract', async() => {
  const onSubmit = vi.fn();
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const writeText = vi.fn().mockRejectedValue(new Error('Access denied'));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  try {
    render(
      <ContractMethodForm
        data={{
          type: 'function', name: 'lookup', inputs: [ { name: 'key', type: 'string' } ],
          outputs: [], stateMutability: 'view', is_invalid: false,
        }}
        attempt={ 0 }
        onSubmit={ onSubmit }
        onReset={ vi.fn() }
        isOpen
      />,
    );
    const input = screen.getByRole('textbox');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'abc' } });
    fireEvent.blur(input);
    const copy = () => screen.getByRole('button', { name: 'Copy calldata' });
    await waitFor(() => expect(copy().hasAttribute('disabled')).toBe(false));
    fireEvent.click(copy());
    expect(await screen.findByText('Unable to copy calldata.')).toBeTruthy();
    expect(writeText).toHaveBeenCalledOnce();
    expect(screen.queryByText('Copied')).toBeNull();
    expect(onSubmit).not.toHaveBeenCalled();
  } finally {
    if (original) {
      Object.defineProperty(navigator, 'clipboard', original);
    } else {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
  }
});
