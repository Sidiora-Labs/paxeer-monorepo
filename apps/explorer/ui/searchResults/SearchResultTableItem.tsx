import { chakra, Text, Flex, Box } from '@chakra-ui/react';
import React from 'react';
import xss from 'xss';

import type { SearchResultItem } from 'types/client/search';
import type { AddressFormat } from 'types/views/address';

import { route } from 'nextjs-routes';

import { toBech32Address } from 'lib/address/bech32';
import { getRegistryEntry, isRegistryName } from 'lib/address/registry';
import dayjs from 'lib/date/dayjs';
import { formatPrice } from 'lib/formatMarket';
import highlightText from 'lib/highlightText';
import * as mixpanel from 'lib/mixpanel/index';
import { saveToRecentKeywords } from 'lib/recentSearchKeywords';
import { Badge } from 'toolkit/chakra/badge';
import { useColorMode } from 'toolkit/chakra/color-mode';
import { Image } from 'toolkit/chakra/image';
import { Link } from 'toolkit/chakra/link';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { TableCell, TableRow } from 'toolkit/chakra/table';
import { Tag } from 'toolkit/chakra/tag';
import { SECOND } from 'toolkit/utils/consts';
import { ADDRESS_REGEXP } from 'toolkit/utils/regexp';
import ContractCertifiedLabel from 'ui/shared/ContractCertifiedLabel';
import CopyToClipboard from 'ui/shared/CopyToClipboard';
import * as AddressEntity from 'ui/shared/entities/address/AddressEntity';
import * as BlobEntity from 'ui/shared/entities/blob/BlobEntity';
import * as BlockEntity from 'ui/shared/entities/block/BlockEntity';
import * as EnsEntity from 'ui/shared/entities/ens/EnsEntity';
import * as OperationEntity from 'ui/shared/entities/operation/OperationEntity';
import * as TokenEntity from 'ui/shared/entities/token/TokenEntity';
import * as TxEntity from 'ui/shared/entities/tx/TxEntity';
import * as UserOpEntity from 'ui/shared/entities/userOp/UserOpEntity';
import HashStringShortenDynamic from 'ui/shared/HashStringShortenDynamic';
import IconSvg from 'ui/shared/IconSvg';
import { AddressCell, ScanPreviewButton } from 'ui/shared/scan';
import type { SearchResultAppItem } from 'ui/shared/search/utils';
import { getItemCategory, searchItemTitles } from 'ui/shared/search/utils';
import TacOperationStatus from 'ui/shared/statusTag/TacOperationStatus';
import TimeWithTooltip from 'ui/shared/time/TimeWithTooltip';

import SearchResultEntityTag from './SearchResultEntityTag';

interface Props {
  data: SearchResultItem | SearchResultAppItem;
  searchTerm: string;
  isLoading?: boolean;
  addressFormat?: AddressFormat;
}

const ResultAddress = ({ hash, robust, verified }: { hash: string; robust?: string | null; verified: boolean }) => (
  <Flex align="center">
    <AddressCell address={{ hash, filecoin: { robust } }}/>
    { verified && <IconSvg name="status/success" boxSize="3.5" color="positive" ml={ 1 } flexShrink={ 0 }/> }
  </Flex>
);

const SearchResultTableItem = ({ data, searchTerm, isLoading, addressFormat }: Props) => {

  const handleLinkClick = React.useCallback((e: React.MouseEvent<HTMLAnchorElement>) => {
    saveToRecentKeywords(searchTerm);
    mixpanel.logEvent(mixpanel.EventTypes.SEARCH_QUERY, {
      'Search query': searchTerm,
      'Source page type': 'Search results',
      'Result URL': e.currentTarget.href,
    });
  }, [ searchTerm ]);

  const { colorMode } = useColorMode();

  if (isLoading) {
    return (
      <TableRow aria-busy="true">
        <TableCell>
          <Flex alignItems="center">
            <Skeleton loading boxSize="20px" mr={ 2 } flexShrink={ 0 }/>
            <Skeleton loading h="1lh" flex={ 1 } minW={ 0 }/>
          </Flex>
        </TableCell>
        <TableCell verticalAlign="middle"><Skeleton loading h="1lh" w="100%"/></TableCell>
        <TableCell verticalAlign="middle" isNumeric><Skeleton loading h="1lh" w={ 12 } ml="auto" maxW="100%"/></TableCell>
        <TableCell verticalAlign="middle"><Skeleton loading h="1lh" w={ 10 } maxW="100%"/></TableCell>
      </TableRow>
    );
  }

  const content = (() => {
    switch (data.type) {
      case 'token': {
        const name = data.name + (data.symbol ? ` (${ data.symbol })` : '');

        return (
          <>
            <TableCell>
              <Flex alignItems="center">
                <TokenEntity.Icon token={{ ...data, type: data.token_type }} isLoading={ isLoading }/>
                <Link
                  href={ route({ pathname: '/token/[hash]', query: { hash: data.address_hash } }) }
                  fontWeight="bold"
                  wordBreak="break-all"
                  overflow="hidden"
                  loading={ isLoading }
                  onClick={ handleLinkClick }
                >
                  <Skeleton
                    loading={ isLoading }
                    overflow="hidden"
                    textOverflow="ellipsis"
                    whiteSpace="nowrap"
                    dangerouslySetInnerHTML={{ __html: highlightText(name, searchTerm) }}
                  />
                </Link>
                { data.launched_on_incipio && <Badge ml={ 1 } flexShrink={ 0 } colorPalette="green">incipio</Badge> }
                { data.certified && <ContractCertifiedLabel iconSize={ 4 } boxSize={ 4 } ml={ 1 }/> }
                { data.is_verified_via_admin_panel && !data.certified && <IconSvg name="certified" boxSize={ 4 } ml={ 1 } color="positive"/> }
                { data.reputation && <TokenEntity.Reputation value={ data.reputation }/> }
              </Flex>
            </TableCell>
            <TableCell>
              { data.address_hash && (
                <ResultAddress hash={ data.address_hash } robust={ data.filecoin_robust_address } verified={ data.is_smart_contract_verified }/>
              ) }
            </TableCell>
            <TableCell verticalAlign="middle" isNumeric>
              <Skeleton loading={ isLoading } whiteSpace="nowrap" overflow="hidden">
                <Text overflow="hidden" whiteSpace="nowrap" textOverflow="ellipsis" fontWeight="bold">
                  { data.token_type === 'ERC-20' && data.exchange_rate && (formatPrice(data.exchange_rate) ?? '—') }
                  { data.token_type !== 'ERC-20' && data.total_supply && `Items ${ Number(data.total_supply).toLocaleString() }` }
                </Text>
              </Skeleton>
            </TableCell>
          </>
        );
      }

      case 'metadata_tag':
      case 'contract':
      case 'address': {
        const shouldHighlightHash = ADDRESS_REGEXP.test(searchTerm);
        const registryEntry = getRegistryEntry(data.address_hash, data.type === 'contract' || data.is_smart_contract_address);
        const addressName = (data.name && !isRegistryName(registryEntry, data.name) ? data.name : undefined) ||
          (data.ens_info?.name && !isRegistryName(registryEntry, data.ens_info.name) ? data.ens_info.name : undefined);
        const address = {
          hash: data.address_hash,
          filecoin: {
            robust: data.filecoin_robust_address,
          },
          is_contract: data.type === 'contract' || data.is_smart_contract_address,
          is_verified: data.is_smart_contract_verified,
          name: null,
          implementations: null,
          ens_domain_name: null,
        };
        const expiresText = data.ens_info?.expiry_date ? ` (expires ${ dayjs(data.ens_info.expiry_date).fromNow() })` : '';
        const hash = addressFormat === 'bech32' ? toBech32Address(data.address_hash) : data.address_hash;

        return (
          <>
            <TableCell verticalAlign="middle">
              <AddressEntity.RegistryContainer address={ address }>
                <AddressEntity.Icon address={ address }/>
                <AddressEntity.Link
                  address={ address }
                  onClick={ handleLinkClick }
                >
                  <AddressEntity.Content
                    asProp={ shouldHighlightHash ? 'mark' : 'span' }
                    address={{ ...address, hash }}
                    textStyle="sm"
                    fontWeight="bold"
                  />
                </AddressEntity.Link>
                <AddressEntity.Copy address={{ ...address, hash }}/>
              </AddressEntity.RegistryContainer>
            </TableCell>
            <TableCell verticalAlign="middle">
              { addressName && (
                <Flex alignItems="center">
                  <Text
                    overflow="hidden"
                    whiteSpace="nowrap"
                    textOverflow="ellipsis"
                  >
                    <span dangerouslySetInnerHTML={{ __html: shouldHighlightHash ? xss(addressName) : highlightText(addressName, searchTerm) }}/>
                    { data.ens_info && (
                      data.ens_info.names_count > 1 ? (
                        <chakra.span color="text.secondary">
                          { data.ens_info.names_count > 39 ? '40+' : `+${ data.ens_info.names_count - 1 }` }
                        </chakra.span>
                      ) :
                        <chakra.span color="text.secondary">{ expiresText }</chakra.span>
                    ) }
                  </Text>
                  { data.certified && <ContractCertifiedLabel iconSize={ 4 } boxSize={ 4 } mx={ 1 }/> }
                </Flex>
              ) }
            </TableCell>
            <TableCell isNumeric>
              { data.type === 'metadata_tag' && (
                <SearchResultEntityTag metadata={ data.metadata } addressHash={ hash } searchTerm={ searchTerm }/>
              ) }
            </TableCell>
          </>
        );
      }

      case 'label': {

        return (
          <>
            <TableCell>
              <Flex alignItems="center">
                <IconSvg name="publictags" boxSize={ 6 } mr={ 2 } color="icon.primary"/>
                <Link
                  href={ route({ pathname: '/address/[hash]', query: { hash: data.address_hash } }) }
                  fontWeight="bold"
                  wordBreak="break-all"
                  loading={ isLoading }
                  onClick={ handleLinkClick }
                >
                  <span dangerouslySetInnerHTML={{ __html: highlightText(data.name, searchTerm) }}/>
                </Link>
              </Flex>
            </TableCell>
            <TableCell>
              { data.address_hash && (
                <ResultAddress hash={ data.address_hash } robust={ data.filecoin_robust_address } verified={ data.is_smart_contract_verified }/>
              ) }
            </TableCell>
          </>
        );
      }

      case 'cluster': {
        return (
          <>
            <TableCell>{ data.cluster_info.name }</TableCell>
            <TableCell>
              <ResultAddress hash={ data.address_hash } robust={ data.filecoin_robust_address } verified={ data.is_smart_contract_verified }/>
            </TableCell>
          </>
        );
      }

      case 'app': {
        const title = <span dangerouslySetInnerHTML={{ __html: highlightText(data.app.title, searchTerm) }}/>;
        return (
          <>
            <TableCell>
              <Flex alignItems="center">
                <Image
                  borderRadius="base"
                  boxSize={ 6 }
                  mr={ 2 }
                  src={ colorMode === 'dark' && data.app.logoDarkMode ? data.app.logoDarkMode : data.app.logo }
                  alt={ `${ data.app.title } app icon` }
                />
                <Link
                  href={ data.app.external ?
                    route({ pathname: '/apps', query: { selectedAppId: data.app.id } }) :
                    route({ pathname: '/apps/[id]', query: { id: data.app.id } })
                  }
                  fontWeight="bold"
                  wordBreak="break-all"
                  loading={ isLoading }
                  onClick={ handleLinkClick }
                >
                  { title }
                </Link>
              </Flex>
            </TableCell>
            <TableCell verticalAlign="middle">
              <Text
                overflow="hidden"
                whiteSpace="nowrap"
                textOverflow="ellipsis"
              >
                { data.app.description }
              </Text>
            </TableCell>
          </>
        );
      }

      case 'block': {
        const shouldHighlightHash = data.block_hash.toLowerCase() === searchTerm.toLowerCase();
        const isFutureBlock = data.timestamp === undefined && !isLoading;
        const href = isFutureBlock ?
          route({ pathname: '/block/countdown/[height]', query: { height: String(data.block_number) } }) :
          route({ pathname: '/block/[height_or_hash]', query: { height_or_hash: data.block_hash ?? String(data.block_number) } });

        return (
          <>
            <TableCell>
              <BlockEntity.Container>
                <BlockEntity.Icon isLoading={ isLoading }/>
                <BlockEntity.Link
                  href={ href }
                  onClick={ handleLinkClick }
                  isLoading={ isLoading }
                >
                  <BlockEntity.Content
                    asProp={ shouldHighlightHash ? 'span' : 'mark' }
                    number={ Number(data.block_number) }
                    textStyle="sm"
                    fontWeight="bold"
                    isLoading={ isLoading }
                  />
                </BlockEntity.Link>
              </BlockEntity.Container>
            </TableCell>
            <TableCell fontSize="sm" verticalAlign="middle" colSpan={ isFutureBlock ? 2 : 1 }>
              { isFutureBlock ? (
                <Skeleton loading={ isLoading }>Learn estimated time for this block to be created.</Skeleton>
              ) : (
                <Flex columnGap={ 2 } alignItems="center">
                  { data.block_type === 'reorg' && !isLoading && <Tag flexShrink={ 0 }>Reorg</Tag> }
                  { data.block_type === 'uncle' && !isLoading && <Tag flexShrink={ 0 }>Uncle</Tag> }
                  <Link minW={ 0 } href={ href } onClick={ handleLinkClick }>
                    <HashStringShortenDynamic hash={ data.block_hash } as={ shouldHighlightHash ? 'mark' : 'span' }/>
                  </Link>
                  <CopyToClipboard text={ data.block_hash }/>
                </Flex>
              ) }
            </TableCell>
            { !isFutureBlock && data.timestamp && (
              <TableCell fontSize="sm" verticalAlign="middle" isNumeric>
                <Skeleton loading={ isLoading } color="text.secondary">
                  <TimeWithTooltip timestamp={ data.timestamp }/>
                </Skeleton>
              </TableCell>
            ) }
          </>
        );
      }

      case 'price_update': {
        return (
          <>
            <TableCell fontSize="sm">
              <TxEntity.Container>
                <TxEntity.Icon/>
                <TxEntity.Link
                  isLoading={ isLoading }
                  hash={ data.hash }
                  href={ route({ pathname: '/feed/update/[hash]', query: { hash: data.hash } }) }
                  onClick={ handleLinkClick }
                >
                  <TxEntity.Content
                    asProp="mark"
                    hash={ data.hash }
                    textStyle="sm"
                    fontWeight="bold"
                  />
                </TxEntity.Link>
                <CopyToClipboard text={ data.hash }/>
                <Badge colorPalette="green" ml={ 2 } flexShrink={ 0 }>Price update</Badge>
              </TxEntity.Container>
            </TableCell>
            <TableCell fontSize="sm" verticalAlign="middle" isNumeric>
              <TimeWithTooltip timestamp={ data.timestamp } color="text.secondary"/>
            </TableCell>
          </>
        );
      }

      case 'transaction': {
        return (
          <>
            <TableCell fontSize="sm">
              <TxEntity.Container>
                <TxEntity.Icon/>
                <TxEntity.Link
                  isLoading={ isLoading }
                  hash={ data.transaction_hash }
                  onClick={ handleLinkClick }
                >
                  <TxEntity.Content
                    asProp="mark"
                    hash={ data.transaction_hash }
                    textStyle="sm"
                    fontWeight="bold"
                  />
                </TxEntity.Link>
                <CopyToClipboard text={ data.transaction_hash }/>
              </TxEntity.Container>
            </TableCell>
            <TableCell fontSize="sm" verticalAlign="middle" isNumeric>
              <TimeWithTooltip timestamp={ data.timestamp } color="text.secondary"/>
            </TableCell>
          </>
        );
      }

      case 'zetaChainCCTX': {
        return (
          <>
            <TableCell fontSize="sm">
              <TxEntity.Container>
                <IconSvg name="interop" boxSize={ 5 } marginRight={ 1 } color="text.secondary"/>
                <TxEntity.Link
                  isLoading={ isLoading }
                  hash={ data.cctx.index }
                  href={ route({ pathname: '/cc/tx/[hash]', query: { hash: data.cctx.index } }) }
                  onClick={ handleLinkClick }
                >
                  <TxEntity.Content
                    asProp={ data.cctx.index === searchTerm ? 'mark' : 'span' }
                    hash={ data.cctx.index }
                    textStyle="sm"
                    fontWeight="bold"
                  />
                </TxEntity.Link>
                <CopyToClipboard text={ data.cctx.index }/>
              </TxEntity.Container>
            </TableCell>
            <TableCell fontSize="sm" verticalAlign="middle" isNumeric>
              <TimeWithTooltip timestamp={ Number(data.cctx.last_update_timestamp) * SECOND } color="text.secondary"/>
            </TableCell>
          </>
        );
      }

      case 'tac_operation': {
        return (
          <>
            <TableCell fontSize="sm">
              <OperationEntity.Container>
                <OperationEntity.Icon type={ data.tac_operation.type }/>
                <OperationEntity.Link
                  isLoading={ isLoading }
                  id={ data.tac_operation.operation_id }
                  onClick={ handleLinkClick }
                >
                  <OperationEntity.Content
                    asProp="mark"
                    id={ data.tac_operation.operation_id }
                    textStyle="sm"
                    fontWeight="bold"
                    mr={ 2 }
                  />
                </OperationEntity.Link>
                <CopyToClipboard text={ data.tac_operation.operation_id }/>
                <TacOperationStatus status={ data.tac_operation.type }/>
              </OperationEntity.Container>
            </TableCell>
            <TableCell fontSize="sm" verticalAlign="middle" isNumeric>
              <TimeWithTooltip timestamp={ data.tac_operation.timestamp } color="text.secondary"/>
            </TableCell>
          </>
        );
      }

      case 'blob': {
        return (
          <TableCell fontSize="sm">
            <BlobEntity.Container>
              <BlobEntity.Icon/>
              <BlobEntity.Link
                isLoading={ isLoading }
                hash={ data.blob_hash }
                onClick={ handleLinkClick }
              >
                <BlobEntity.Content
                  asProp="mark"
                  hash={ data.blob_hash }
                  textStyle="sm"
                  fontWeight="bold"
                />
              </BlobEntity.Link>
              <CopyToClipboard text={ data.blob_hash }/>
            </BlobEntity.Container>
          </TableCell>
        );
      }

      case 'user_operation': {
        return (
          <>
            <TableCell fontSize="sm">
              <UserOpEntity.Container>
                <UserOpEntity.Icon/>
                <UserOpEntity.Link
                  isLoading={ isLoading }
                  hash={ data.user_operation_hash }
                  onClick={ handleLinkClick }
                >
                  <UserOpEntity.Content
                    asProp="mark"
                    hash={ data.user_operation_hash }
                    textStyle="sm"
                    fontWeight="bold"
                  />
                </UserOpEntity.Link>
                <CopyToClipboard text={ data.user_operation_hash }/>
              </UserOpEntity.Container>
            </TableCell>
            <TableCell fontSize="sm" verticalAlign="middle" isNumeric>
              <TimeWithTooltip timestamp={ data.timestamp } color="text.secondary"/>
            </TableCell>
          </>
        );
      }

      case 'ens_domain': {
        const expiry = data.ens_info.expiry_date ? ` expires ${ dayjs(data.ens_info.expiry_date).fromNow() }` : '';
        const expiresText = data.ens_info.protocol?.id === 'pax' ? 'Active' : expiry;

        return (
          <>
            <TableCell fontSize="sm">
              <EnsEntity.Container>
                <EnsEntity.Icon protocol={ data.ens_info.protocol }/>
                <Link
                  href={ data.address_hash && data.ens_info.protocol?.id !== 'pax' ?
                    route({ pathname: '/address/[hash]', query: { hash: data.address_hash } }) :
                    route({ pathname: '/name-services/domains/[name]', query: { name: data.ens_info.name } })
                  }
                  fontWeight="bold"
                  wordBreak="break-all"
                  loading={ isLoading }
                  onClick={ handleLinkClick }
                  overflow="hidden"
                >
                  <Skeleton
                    loading={ isLoading }
                    dangerouslySetInnerHTML={{ __html: highlightText(data.ens_info.name, searchTerm) }}
                    whiteSpace="normal" overflowWrap="anywhere"
                    overflow="hidden"
                    textOverflow="ellipsis"
                  />
                </Link>
              </EnsEntity.Container>
            </TableCell>
            <TableCell>
              { data.address_hash && (
                <ResultAddress hash={ data.address_hash } robust={ data.filecoin_robust_address } verified={ data.is_smart_contract_verified }/>
              ) }
            </TableCell>
            <TableCell>
              { data.ens_info.names_count > 1 ?
                <chakra.span color="text.secondary"> ({ data.ens_info.names_count > 39 ? '40+' : `+${ data.ens_info.names_count - 1 }` })</chakra.span> :
                <chakra.span color="text.secondary">{ expiresText }</chakra.span> }
            </TableCell>
          </>
        );
      }
    }
  })();

  const category = getItemCategory(data);

  return (
    <TableRow>
      { (data.type === 'transaction' || data.type === 'price_update') && (
        <TableCell>
          <ScanPreviewButton label="Preview transaction">
            <Box maxW="280px" overflowWrap="anywhere">
              <Text fontWeight="semibold">{ data.type === 'transaction' ? 'Transaction' : `Price update in block ${ data.block_number }` }</Text>
              { data.type === 'transaction' ? data.transaction_hash : data.hash }
              <TimeWithTooltip timestamp={ data.timestamp } timeFormat="absolute"/>
            </Box>
          </ScanPreviewButton>
        </TableCell>
      ) }
      { content }
      <TableCell fontSize="sm" textTransform="capitalize" verticalAlign="middle">
        <Skeleton loading={ isLoading } color="text.secondary" display="inline-block">
          <span>{ category ? searchItemTitles[category].itemTitle : '' }</span>
        </Skeleton>
      </TableCell>
    </TableRow>
  );
};

export default React.memo(SearchResultTableItem);
