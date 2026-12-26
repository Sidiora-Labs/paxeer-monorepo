// @vitest-environment jsdom

import React from 'react';

import config from 'configs/app';
import { verified } from 'mocks/contract/info';
import { render } from 'ui/shared/layout/testWrapper';
import { expect, it, vi } from 'vitest';

import { ContractSourceCode } from './ContractSourceCode';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());
vi.mock('ui/shared/monaco/CodeEditor', () => ({ 'default': () => null }));

it.each([ true, false ])('respects diagram permission %s and the configured feature', (allowed) => {
  const data = { ...verified, can_be_visualized_via_sol2uml: allowed };
  const { queryByText } = render(<ContractSourceCode data={ data } sourceAddress="0x1"/>);
  expect(Boolean(queryByText('View UML diagram'))).toBe(allowed && config.features.sol2uml.isEnabled);
});
