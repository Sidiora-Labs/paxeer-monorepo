import type { ConditionalValue } from '@chakra-ui/react';
import { Flex, Grid, chakra, useBreakpointValue } from '@chakra-ui/react';
import React from 'react';

import { getRegistryEntry } from 'lib/address/registry';
import type { EntityProps } from 'ui/shared/entities/address/AddressEntity';
import AddressEntity from 'ui/shared/entities/address/AddressEntity';
import AddressEntityWithTokenFilter from 'ui/shared/entities/address/AddressEntityWithTokenFilter';
import { ScanDirectionBadge } from 'ui/shared/scan';

import AddressEntityZetaChain from '../entities/address/AddressEntityZetaChain';
import AddressFromToIcon from './AddressFromToIcon';
import { getTxCourseType } from './utils';

type Mode = 'compact' | 'long';

interface Props {
  from: { hash: string } | { hash: string; chainId: string; chainType: 'zeta' };
  to: { hash: string } | { hash: string; chainId: string; chainType: 'zeta' } | null;
  current?: string;
  mode?: Mode | ConditionalValue<Mode>;
  className?: string;
  isLoading?: boolean;
  tokenHash?: string;
  tokenSymbol?: string;
  truncation?: EntityProps['truncation'];
  noIcon?: boolean;
}

const AddressFromTo = ({
  from,
  to,
  current,
  mode: modeProp,
  truncation = 'constant',
  className, isLoading, tokenHash = '', tokenSymbol = '', noIcon }: Props) => {
  const mode = useBreakpointValue(
    {
      base: (typeof modeProp === 'object' && 'base' in modeProp ? modeProp.base : modeProp),
      lg: (typeof modeProp === 'object' && 'lg' in modeProp ? modeProp.lg : modeProp),
      xl: (typeof modeProp === 'object' && 'xl' in modeProp ? modeProp.xl : modeProp),
    },
  ) ?? 'long';

  const EntityFrom = (() => {
    if ('chainType' in from && from.chainType === 'zeta') {
      return AddressEntityZetaChain;
    }
    if (tokenHash && tokenSymbol) {
      return AddressEntityWithTokenFilter;
    }
    return AddressEntity;
  })();

  const EntityTo = (() => {
    if (to && 'chainType' in to && to.chainType === 'zeta') {
      return AddressEntityZetaChain;
    }
    if (tokenHash && tokenSymbol) {
      return AddressEntityWithTokenFilter;
    }
    return AddressEntity;
  })();

  const isOutgoing = current ? current.toLowerCase() === from.hash.toLowerCase() : false;
  const isIncoming = current ? current.toLowerCase() === to?.hash?.toLowerCase() : false;

  const courseType = getTxCourseType(from.hash, to?.hash, current);
  const direction = courseType === 'in' || courseType === 'out' ? courseType : null;

  const fromChainId = 'chainType' in from && from.chainType === 'zeta' ? from.chainId : undefined;
  const toChainId = to && 'chainType' in to && to.chainType === 'zeta' ? to.chainId : undefined;
  const isRegistryFrom = !('chainType' in from) && Boolean(getRegistryEntry(from.hash));
  const isRegistryTo = Boolean(to && !('chainType' in to) && getRegistryEntry(to.hash));

  if (mode === 'compact') {
    return (
      <Flex className={ className } flexDir="column" rowGap={ 3 }>
        <Flex alignItems="center" columnGap={ 2 }>
          { direction ? (
            <ScanDirectionBadge direction={ direction } isLoading={ isLoading }/>
          ) : (
            <AddressFromToIcon
              isLoading={ isLoading }
              type={ courseType }
              transform="rotate(90deg)"
            />
          ) }
          <EntityFrom
            address={ from }
            isLoading={ isLoading }
            noLink={ isOutgoing }
            noCopy={ isOutgoing }
            noIcon={ noIcon }
            tokenHash={ tokenHash }
            tokenSymbol={ tokenSymbol }
            truncation={ truncation }
            maxW="calc(100% - var(--chakra-spacing-7))"
            w="min-content"
            chainId={ fromChainId }
          />
        </Flex>
        { to && (
          <EntityTo
            address={ to }
            isLoading={ isLoading }
            noLink={ isIncoming }
            noCopy={ isIncoming }
            noIcon={ noIcon }
            tokenHash={ tokenHash }
            tokenSymbol={ tokenSymbol }
            truncation={ truncation }
            maxW="calc(100% - var(--chakra-spacing-7))"
            w="min-content"
            ml={ 7 }
            chainId={ toChainId }
          />
        ) }
      </Flex>
    );
  }

  const iconSize = 20;

  return (
    <Grid
      className={ className }
      alignItems="center"
      gridTemplateColumns={ `minmax(0, min-content) ${ direction ? 'max-content' : `${ iconSize }px` } minmax(0, min-content)` }
      css={{
        '@media (max-width: 834px)': {
          gridTemplateColumns: `minmax(0, max-content) ${ direction ? 'max-content' : `${ iconSize }px` } minmax(0, max-content)`,
          '& > [data-entity]': { flexWrap: 'wrap' },
          '& > [data-entity] [data-entity-link]': { flexBasis: 0, flexGrow: 1 },
          '& > [data-entity] [data-entity-content] > span': {
            display: 'block', maxW: 'full', overflow: 'hidden', textOverflow: 'ellipsis',
          },
          '& > .address-from-to_registry': {
            gridColumn: '1 / -1', width: '100%', maxWidth: '100%', minWidth: 0, marginLeft: 0,
          },
          '& > .address-from-to_registry [data-entity-link]': {
            minWidth: 0, whiteSpace: 'normal',
          },
          '& > .address-from-to_registry [data-entity-content]': {
            minWidth: 0, whiteSpace: 'normal', overflow: 'visible', textOverflow: 'clip', wordBreak: 'break-word',
          },
        },
      }}
    >
      <EntityFrom
        address={ from }
        isLoading={ isLoading }
        noLink={ isOutgoing }
        noCopy={ isOutgoing }
        noIcon={ noIcon }
        tokenHash={ tokenHash }
        tokenSymbol={ tokenSymbol }
        truncation={ truncation }
        mr={ isOutgoing ? 4 : 2 }
        chainId={ fromChainId }
        className={ isRegistryFrom ? 'address-from-to_registry' : undefined }
        w="auto"
      />
      { direction ? (
        <ScanDirectionBadge direction={ direction } isLoading={ isLoading }/>
      ) : (
        <AddressFromToIcon
          isLoading={ isLoading }
          type={ courseType }
        />
      ) }
      { to && (
        <EntityTo
          address={ to }
          isLoading={ isLoading }
          noLink={ isIncoming }
          noCopy={ isIncoming }
          noIcon={ noIcon }
          tokenHash={ tokenHash }
          tokenSymbol={ tokenSymbol }
          truncation={ truncation }
          ml={ 3 }
          chainId={ toChainId }
          className={ isRegistryTo ? 'address-from-to_registry' : undefined }
          w="auto"
        />
      ) }
    </Grid>
  );
};

export default chakra(AddressFromTo);
