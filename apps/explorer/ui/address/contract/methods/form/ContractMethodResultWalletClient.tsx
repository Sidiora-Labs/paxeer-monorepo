import { chakra, Spinner, Box } from '@chakra-ui/react';
import { useQuery } from '@tanstack/react-query';
import React from 'react';
import type { Hash, ReplacementReason } from 'viem';
import { usePublicClient } from 'wagmi';

import type { FormSubmitResultWalletClient } from '../types';

import { route } from 'nextjs-routes';

import config from 'configs/app';
import { isInjected } from 'configs/app/features/blockchainInteraction';
import { Alert } from 'toolkit/chakra/alert';
import { Button } from 'toolkit/chakra/button';
import { Link } from 'toolkit/chakra/link';

import waitForWriteReceipt from './waitForWriteReceipt';

interface Props {
  data: FormSubmitResultWalletClient['data'];
  onSettle: () => void;
}

// Read the receipt directly in both modes without replaying a reverted transaction.
const ContractMethodResultWalletClient = ({ data, onSettle }: Props) => {
  const client = usePublicClient({ chainId: isInjected ? Number(config.chain.id) : undefined });
  const hash = 'hash' in data ? data.hash : undefined;
  const txInfo = useQuery({
    queryKey: [ 'writeReceipt', client?.uid, hash ],
    enabled: Boolean(hash),
    retry: false,
    networkMode: 'always',
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) => {
      if (!client || !hash) throw new Error('Receipt unavailable.');
      return waitForWriteReceipt(client, hash, signal);
    },
  });
  return <ContractMethodResultWalletClientDumb key={ hash } data={ data } onSettle={ onSettle } txInfo={ txInfo }/>;
};

export interface PropsDumb extends Props {
  txInfo: {
    status: 'pending' | 'error' | 'success';
    data?: { status?: string; transactionHash?: Hash; reason?: ReplacementReason | 'replacementWithoutReceipt' };
    refetch?: () => void;
    error: Error | null;
  };
}

export const ContractMethodResultWalletClientDumb = ({ data, onSettle, txInfo }: PropsDumb) => {
  const submittedHash = 'hash' in data ? data.hash : undefined;
  const { data: receipt, refetch } = txInfo;
  const txHash = receipt?.transactionHash ?? (receipt?.reason ? undefined : submittedHash);
  const settled = React.useRef(false);
  const handleRefetch = React.useCallback(() => {
    refetch?.();
  }, [ refetch ]);

  React.useEffect(() => {
    if (!settled.current && (!submittedHash || txInfo.status !== 'pending')) {
      settled.current = true;
      onSettle();
    }
  }, [ onSettle, submittedHash, txInfo.status ]);

  const txLink = txHash ? (
    <Link href={ route({ pathname: '/tx/[hash]', query: { hash: txHash } }) }>View transaction details</Link>
  ) : null;

  const content = (() => {
    if ('message' in data) {
      return <Alert status="error" textStyle="sm">{ data.message }</Alert>;
    }

    if (txInfo.status === 'pending') {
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

    if (receipt?.reason === 'cancelled') {
      return <>You cancelled this call in your wallet. It did not run. { txLink }</>;
    }

    if (receipt?.reason === 'replaced') {
      return <>Your wallet sent a different transaction. This call did not run. { txLink }</>;
    }

    const differentHash = receipt?.transactionHash && receipt.transactionHash.toLowerCase() !== submittedHash?.toLowerCase();
    if (receipt?.reason === 'replacementWithoutReceipt' || (differentHash && !receipt?.reason)) {
      return <>Your wallet replaced this transaction. Check your wallet to see whether the call ran before you send it again. { txLink }</>;
    }

    if (receipt?.status === 'reverted') {
      return <Alert status="error" textStyle="sm">Transaction reverted. { txLink }</Alert>;
    }

    if (receipt?.status === 'success') {
      return <><span>Transaction has been confirmed. </span>{ txLink }</>;
    }

    return (
      <>
        <span>Transaction is not confirmed yet. </span>{ txLink }
        <Box mt={ 2 }>
          <Button size="sm" variant="outline" type="button" onClick={ handleRefetch }>Check again</Button>
        </Box>
      </>
    );
  })();

  return (
    <Box textStyle="sm" alignItems="center" whiteSpace="pre-wrap" wordBreak="normal" overflowWrap="anywhere">
      { content }
    </Box>
  );
};

export default React.memo(ContractMethodResultWalletClient);
