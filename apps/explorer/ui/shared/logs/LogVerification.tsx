import React from 'react';

import type { Log } from 'types/api/log';

import { route } from 'nextjs-routes';

import { Alert } from 'toolkit/chakra/alert';
import { Link } from 'toolkit/chakra/link';
import { Tag } from 'toolkit/chakra/tag';

const message = 'To see accurate decoded input data, the contract must be verified.';
const Grouped = React.createContext(false);

export function useGroupedVerification() {
  return React.useContext(Grouped);
}

export function needsVerification({ decoded, address }: Pick<Log, 'decoded' | 'address'>) {
  return !decoded && !address.is_verified;
}

export function LogVerificationGroup({ logs, children }: React.PropsWithChildren<{ logs: Array<Log> }>) {
  const grouped = logs.filter(needsVerification).length > 1;
  return (
    <Grouped.Provider value={ grouped }>
      { grouped && <Alert role="alert" status="warning" whiteSpace="normal">{ message }</Alert> }
      { children }
    </Grouped.Provider>
  );
}

export default function LogVerification({ hash }: { hash: string }) {
  const grouped = useGroupedVerification();
  const href = route({ pathname: '/address/[hash]/contract-verification', query: { hash } });
  if (grouped) {
    return (
      <Link href={ href } alignSelf="center" flexShrink={ 0 } aria-label={ `Verify the contract at ${ hash }` }>
        <Tag variant="outlined">Not verified</Tag>
      </Link>
    );
  }
  return (
    <Alert role="alert" status="warning" whiteSpace="normal" descriptionProps={{ display: 'block' }}>
      { message }{ ' ' }<Link href={ href }>Verify the contract here</Link>
    </Alert>
  );
}
