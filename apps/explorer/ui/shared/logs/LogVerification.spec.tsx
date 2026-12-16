// @vitest-environment jsdom

import React from 'react';

import { LOG } from 'stubs/log';
import { render } from 'ui/shared/layout/testWrapper';
import { expect, test } from 'vitest';

import LogVerification, { LogVerificationGroup } from './LogVerification';

const logs = [ '1', '2', '3' ].map((digit) => ({
  ...LOG, decoded: null, address: { ...LOG.address, hash: '0x' + digit.repeat(40), is_verified: false },
}));

test('one warning includes a space before the verification link', () => {
  const { container } = render(<LogVerification hash={ logs[0].address.hash }/>);
  expect(container.textContent).toContain('verified. Verify the contract here');
});

test('several unverified logs share a warning and link to their own contracts', () => {
  const { container } = render(
    <LogVerificationGroup logs={ logs }>
      { logs.map(({ address }) => <LogVerification key={ address.hash } hash={ address.hash }/>) }
    </LogVerificationGroup>,
  );
  expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1);
  const links = Array.from(container.querySelectorAll('a'));
  expect(links.map((link) => link.textContent)).toEqual([ 'Not verified', 'Not verified', 'Not verified' ]);
  expect(links.map((link) => link.getAttribute('href'))).toEqual(logs.map(({ address }) => `/address/${ address.hash }/contract-verification`));
});
