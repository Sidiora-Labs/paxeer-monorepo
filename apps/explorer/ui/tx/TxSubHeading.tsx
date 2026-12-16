import { Flex, Center, Box } from '@chakra-ui/react';
import { useRouter } from 'next/router';
import React from 'react';

import type { AddressParam } from 'types/api/addressParams';

import { route, routeParams } from 'nextjs/routes';

import config from 'configs/app';
import useApiQuery from 'lib/api/useApiQuery';
import { useMultichainContext } from 'lib/contexts/multichain';
import { publicClient } from 'lib/web3/client';
import { NOVES_TRANSLATE } from 'stubs/noves/NovesTranslate';
import { TX_INTERPRETATION } from 'stubs/txInterpretation';
import { Badge } from 'toolkit/chakra/badge';
import { Link } from 'toolkit/chakra/link';
import AccountActionsMenu from 'ui/shared/AccountActionsMenu/AccountActionsMenu';
import AppActionButton from 'ui/shared/AppActionButton/AppActionButton';
import useAppActionData from 'ui/shared/AppActionButton/useAppActionData';
import CopyToClipboard from 'ui/shared/CopyToClipboard';
import { TX_ACTIONS_BLOCK_ID } from 'ui/shared/DetailedInfo/DetailedInfoActionsWrapper';
import IconSvg from 'ui/shared/IconSvg';
import NetworkExplorers from 'ui/shared/NetworkExplorers';
import { TitleRow, ChipsRow, DetailCard } from 'ui/shared/scan';
import TxInterpretation from 'ui/shared/tx/interpretation/TxInterpretation';

import { createNovesSummaryObject } from './assetFlows/utils/createNovesSummaryObject';
import type { TxQuery } from './useTxQuery';

const apiDocsFeature = config.features.apiDocs;

export const TxApiEntry = () => {
  if (!apiDocsFeature.isEnabled) {
    return null;
  }

  return (
    <Link
      href={ route({ pathname: '/api-docs' }) }
      display="inline-flex"
      alignItems="center"
      columnGap={ 1 }
      textStyle="sm"
      fontWeight="medium"
      borderWidth="1px"
      borderColor="hairline"
      borderRadius="6px"
      px={ 2 }
      h="30px"
      data-tx-api-entry
    >
      <IconSvg name="API" boxSize={ 4 }/>
      <span>API</span>
    </Link>
  );
};

type Props = {
  hash: string;
  hasTag: boolean;
  txQuery: TxQuery;
  titleContentAfter?: React.ReactNode;
};

const TxSubHeading = ({ hash, hasTag, txQuery, titleContentAfter }: Props) => {
  const router = useRouter();
  const multichainContext = useMultichainContext();
  const appActionData = useAppActionData(txQuery.data?.to?.hash, !txQuery.isPlaceholderData);

  // A transaction's neighbours are the transactions beside it in its own block, so the previous and
  // the next control resolve the hash at the neighbouring index through the node the frontend
  // already reads for the degraded view, then open that transaction's page.
  const blockNumber = txQuery.data?.block_number ?? null;
  const position = txQuery.data?.position ?? null;
  const hasNeighbours = Boolean(publicClient) && blockNumber !== null && position !== null && !txQuery.isPlaceholderData;

  const handlePrevNextClick = React.useCallback((direction: 'prev' | 'next') => {
    if (!publicClient || blockNumber === null || position === null) {
      return;
    }

    const index = direction === 'next' ? position + 1 : position - 1;

    if (index < 0) {
      return;
    }

    publicClient
      .getTransaction({ blockNumber: BigInt(blockNumber), index })
      .then((neighbour) => router.push(
        routeParams({ pathname: '/tx/[hash]', query: { hash: neighbour.hash } }, { chain: multichainContext?.chain }),
      ))
      .catch(() => undefined);
  }, [ blockNumber, position, router, multichainContext ]);

  const previous = React.useCallback(() => handlePrevNextClick('prev'), [ handlePrevNextClick ]);
  const next = React.useCallback(() => handlePrevNextClick('next'), [ handlePrevNextClick ]);

  return (
    <Box data-tx-sub-heading>
      <TitleRow
        kind="Transaction Details"
        icon={ <IconSvg name="transactions" boxSize={ 6 }/> }
        subject={ hash }
        actions={ <CopyToClipboard text={ hash }/> }
        onPrevious={ hasNeighbours && position ? previous : undefined }
        onNext={ hasNeighbours ? next : undefined }
      />
      <Box mt={ 3 }>
        <ChipsRow actions={ (
          <>
            { !hasTag && <AccountActionsMenu isLoading={ txQuery.isPlaceholderData }/> }
            { appActionData && <AppActionButton data={ appActionData } txHash={ hash } source="Txn"/> }
            <NetworkExplorers type="tx" pathParam={ hash }/>
          </>
        ) }>
          { txQuery.data?.method && <Badge loading={ txQuery.isPlaceholderData }>{ txQuery.data.method }</Badge> }
          { titleContentAfter }
        </ChipsRow>
      </Box>
    </Box>
  );
};

export const TxSummary = ({ txQuery }: { txQuery: TxQuery }) => {
  const hash = txQuery.isPlaceholderData ? undefined : txQuery.data?.hash;
  const multichainContext = useMultichainContext();
  const feature = multichainContext?.chain?.app_config.features.txInterpretation || config.features.txInterpretation;

  const hasInterpretationFeature = feature.isEnabled;
  const isNovesInterpretation = hasInterpretationFeature && feature.provider === 'noves';

  const txInterpretationQuery = useApiQuery('general:tx_interpretation', {
    pathParams: { hash },
    queryOptions: {
      enabled: Boolean(hash) && (hasInterpretationFeature && !isNovesInterpretation),
      placeholderData: TX_INTERPRETATION,
    },
  });

  const novesInterpretationQuery = useApiQuery('general:noves_transaction', {
    pathParams: { hash },
    queryOptions: {
      enabled: Boolean(hash) && isNovesInterpretation,
      placeholderData: NOVES_TRANSLATE,
    },
  });

  const hasNovesInterpretation = isNovesInterpretation &&
    (novesInterpretationQuery.isPlaceholderData || Boolean(novesInterpretationQuery.data?.classificationData.description));

  const hasInternalInterpretation = (hasInterpretationFeature && !isNovesInterpretation) &&
  (txInterpretationQuery.isPlaceholderData || Boolean(txInterpretationQuery.data?.data.summaries.length));

  const hasViewAllInterpretationsLink =
    !txInterpretationQuery.isPlaceholderData && txInterpretationQuery.data?.data.summaries && txInterpretationQuery.data?.data.summaries.length > 1;

  const addressDataMap: Record<string, AddressParam> = {};
  [ txQuery.data?.from, txQuery.data?.to ]
    .filter((data): data is AddressParam => Boolean(data && data.hash))
    .forEach(data => {
      addressDataMap[data.hash] = data;
    });

  const content = (() => {
    if (hasNovesInterpretation && novesInterpretationQuery.data) {
      const novesSummary = createNovesSummaryObject(novesInterpretationQuery.data);
      return (
        <TxInterpretation
          summary={ novesSummary }
          isLoading={ novesInterpretationQuery.isPlaceholderData || txQuery.isPlaceholderData }
          addressDataMap={ addressDataMap }
          fontSize="14.5px"
          mr={{ base: 0, lg: 2 }}
          isNoves
          chainData={ multichainContext?.chain }
        />
      );
    } else if (hasInternalInterpretation) {
      return (
        <Flex mr={{ base: 0, lg: 2 }} flexWrap="wrap" alignItems="center">
          <TxInterpretation
            summary={ txInterpretationQuery.data?.data.summaries[0] }
            isLoading={ txInterpretationQuery.isPlaceholderData || txQuery.isPlaceholderData }
            addressDataMap={ addressDataMap }
            fontSize="14.5px"
            mr={ hasViewAllInterpretationsLink ? 3 : 0 }
            chainData={ multichainContext?.chain }
          />
          { hasViewAllInterpretationsLink &&
          <Link href={ `#${ TX_ACTIONS_BLOCK_ID }` }>View all</Link> }
        </Flex>
      );
    } else if (hasInterpretationFeature && txQuery.data?.method && txQuery.data?.from && txQuery.data?.to && !txQuery.isPlaceholderData) {
      return (
        <TxInterpretation
          summary={{
            summary_template: `{sender_hash} ${ txQuery.data.status === 'error' ? 'failed to call' : 'called' } {method} on {receiver_hash}`,
            summary_template_variables: {
              sender_hash: {
                type: 'address',
                value: txQuery.data.from,
              },
              method: {
                type: 'method',
                value: txQuery.data.method,
              },
              receiver_hash: {
                type: 'address',
                value: txQuery.data.to,
              },
            },
          }}
          fontSize="14.5px"
          mr={{ base: 0, lg: 2 }}
          chainData={ multichainContext?.chain }
        />
      );
    } else {
      return null;
    }
  })();

  return content ? (
    <DetailCard>
      <Flex gap={ 3 } align="center">
        <Center rounded="full" boxSize="40px" flexShrink={ 0 } bg="accent.soft" color="accent">
          <IconSvg name="transactions" boxSize={ 6 }/>
        </Center>
        <Box minW={ 0 }>
          <Box fontSize="12px" textTransform="uppercase" color="text.muted">Transaction summary</Box>
          { content }
        </Box>
      </Flex>
    </DetailCard>
  ) : null;
};

export default TxSubHeading;
