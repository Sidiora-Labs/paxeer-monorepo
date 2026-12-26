import { chakra, Spinner, Box } from '@chakra-ui/react';
import { useQuery } from '@tanstack/react-query';
import React from 'react';
import { usePublicClient, useWaitForTransactionReceipt } from 'wagmi';

import type { FormSubmitResultWalletClient } from '../types';

import { route } from 'nextjs-routes';

import config from 'configs/app';
import { isInjected } from 'configs/app/features/blockchainInteraction';
import { Alert } from 'toolkit/chakra/alert';
import { Link } from 'toolkit/chakra/link';

interface Props {
  data: FormSubmitResultWalletClient['data'];
  onSettle: () => void;
}

const ContractMethodResultWalletClient = ({ data, onSettle }: Props) => {
  const txHash = data && 'hash' in data ? data.hash as `0x${ string }` : undefined;
  const txInfo = useWaitForTransactionReceipt({
    hash: txHash,
  });

  return <ContractMethodResultWalletClientDumb data={ data } onSettle={ onSettle } txInfo={ txInfo }/>;
};

// Read the actual receipt status without replaying a reverted transaction.
const InjectedResult = ({ data, onSettle }: Props) => {
  const chainId = Number(config.chain.id);
  const client = usePublicClient({ chainId });
  const hash = 'hash' in data ? data.hash : undefined;
  const txInfo = useQuery({
    queryKey: [ 'injectedReceipt', chainId, hash ],
    enabled: Boolean(hash),
    queryFn: async() => {
      if (!client || !hash) throw new Error('Receipt unavailable.');
      return client.waitForTransactionReceipt({ hash, pollingInterval: 1_000 });
    },
  });
  return <ContractMethodResultWalletClientDumb data={ data } onSettle={ onSettle } txInfo={ txInfo }/>;
};

export interface PropsDumb {
  data: FormSubmitResultWalletClient['data'];
  onSettle: () => void;
  txInfo: {
    status: 'pending' | 'error' | 'success';
    data?: { status: string };
    error: Error | null;
  };
}

export const ContractMethodResultWalletClientDumb = ({ data, onSettle, txInfo }: PropsDumb) => {
  const txHash = data && 'hash' in data ? data.hash : undefined;

  React.useEffect(() => {
    if (txInfo.status !== 'pending') {
      onSettle();
    }
  }, [ onSettle, txInfo.status ]);

  if (!data) {
    return null;
  }

  const isErrorResult = 'message' in data;

  const txLink = txHash ? (
    <Link href={ route({ pathname: '/tx/[hash]', query: { hash: txHash } }) }>View transaction details</Link>
  ) : null;

  const content = (() => {
    if (isErrorResult) {
      return (
        <Alert status="error" textStyle="sm">
          { data.message }
        </Alert>
      );
    }

    switch (txInfo.status) {
      case 'success': {
        if (txInfo.data?.status === 'reverted') {
          return <Alert status="error" textStyle="sm">Transaction reverted. { txLink }</Alert>;
        }
        return (
          <>
            <span>Transaction has been confirmed. </span>
            { txLink }
          </>
        );
      }

      case 'pending': {
        return (
          <>
            <Spinner size="sm" mr={ 3 }/>
            <chakra.span verticalAlign="text-bottom">
              { 'Waiting for transaction\'s confirmation. ' }
              { txLink }
            </chakra.span>
          </>
        );
      }

      case 'error': {
        return (
          <Alert status="error" textStyle="sm" descriptionProps={{ flexDir: 'column', alignItems: 'flex-start', rowGap: 1 }}>
            Error: { txInfo.error ? txInfo.error.message : 'Something went wrong' } { txLink }
          </Alert>
        );
      }
    }
  })();

  return (
    <Box
      textStyle="sm"
      alignItems="center"
      whiteSpace="pre-wrap"
      wordBreak="break-all"
    >
      { content }
    </Box>
  );
};

export default React.memo(isInjected ? InjectedResult : ContractMethodResultWalletClient);
