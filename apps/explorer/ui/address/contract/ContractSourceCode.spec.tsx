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

const owner = '0x1111111111111111111111111111111111111111';
const proxy = { ...verified, is_verified: false, verified_twin_address_hash: owner, proxy_type: 'eip1967' as const };
const notice = 'This contract is not verified. The source below belongs to';

it('identifies the source owner with a plain link above borrowed proxy code', () => {
  const { getByText, getByRole } = render(<ContractSourceCode data={ proxy } sourceAddress="0x2"/>);
  const line = getByText(notice);
  const link = getByRole('link', { name: owner });
  expect(line.textContent).toBe(`${ notice } ${ owner }`);
  expect(line.lastChild).toBe(link);
  expect(link.getAttribute('href')).toContain(`/address/${ owner }?tab=contract`);
  expect(line.querySelector('svg')).toBeNull();
});

it.each([
  { kind: 'verified', data: { ...proxy, is_verified: true } },
  { kind: 'retired', data: proxy, retired: true },
  { kind: 'network', data: { ...proxy, deployed_bytecode: '0x363d3d373360601b36523d3d601436013d3d6110175af13d600060003e6024573d6000fd5b3d6000f3' } },
  { kind: 'ordinary twin', data: { ...proxy, proxy_type: null } },
  { kind: 'without source', data: { ...proxy, source_code: null } },
  { kind: 'without owner', data: { ...proxy, verified_twin_address_hash: null } },
])('omits the source attribution for a $kind contract', ({ data, retired }) => {
  const { container } = render(<ContractSourceCode data={ data } sourceAddress="0x2" isRetired={ retired }/>);
  expect(container.textContent).not.toContain(notice);
});
