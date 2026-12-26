import { Box, Flex, GridItem, Text } from '@chakra-ui/react';
import BigNumber from 'bignumber.js';
import { capitalize } from 'es-toolkit';
import { useRouter } from 'next/router';
import React from 'react';

import { ZKSYNC_L2_TX_BATCH_STATUSES } from 'types/api/zkSyncL2';

import { route } from 'nextjs/routes';

import config from 'configs/app';
import getBlockReward from 'lib/block/getBlockReward';
import { useMultichainContext } from 'lib/contexts/multichain';
import getNetworkValidatorTitle from 'lib/networks/getNetworkValidatorTitle';
import * as arbitrum from 'lib/rollups/arbitrum';
import { formatZkSyncL2TxnBatchStatus, layerLabels } from 'lib/rollups/utils';
import getQueryParamString from 'lib/router/getQueryParamString';
import { Badge } from 'toolkit/chakra/badge';
import { Link } from 'toolkit/chakra/link';
import { Skeleton } from 'toolkit/chakra/skeleton';
import { Textarea } from 'toolkit/chakra/textarea';
import { Tooltip } from 'toolkit/chakra/tooltip';
import { ZERO } from 'toolkit/utils/consts';
import { space } from 'toolkit/utils/htmlEntities';
import BlockGasUsage from 'ui/block/BlockGasUsage';
import OptimisticL2TxnBatchDA from 'ui/shared/batch/OptimisticL2TxnBatchDA';
import CopyToClipboard from 'ui/shared/CopyToClipboard';
import * as DetailedInfo from 'ui/shared/DetailedInfo/DetailedInfo';
import DetailedInfoTimestamp from 'ui/shared/DetailedInfo/DetailedInfoTimestamp';
import AddressEntity from 'ui/shared/entities/address/AddressEntity';
import BatchEntityL2 from 'ui/shared/entities/block/BatchEntityL2';
import BlockEntityL1 from 'ui/shared/entities/block/BlockEntityL1';
import TxEntityL1 from 'ui/shared/entities/tx/TxEntityL1';
import HashStringShortenDynamic from 'ui/shared/HashStringShortenDynamic';
import IconSvg from 'ui/shared/IconSvg';
import RawDataSnippet from 'ui/shared/RawDataSnippet';
import { DetailCard, DetailGroup, DetailRow, ExpandCard, StatusPill } from 'ui/shared/scan';
import StatusTag from 'ui/shared/statusTag/StatusTag';
import Utilization from 'ui/shared/Utilization/Utilization';
import GasPriceValue from 'ui/shared/value/GasPriceValue';
import NativeCoinValue from 'ui/shared/value/NativeCoinValue';
import { WEI } from 'ui/shared/value/utils';
import VerificationSteps from 'ui/shared/verificationSteps/VerificationSteps';
import ZkSyncL2TxnBatchHashesInfo from 'ui/txnBatches/zkSyncL2/ZkSyncL2TxnBatchHashesInfo';

import BlockDetailsBaseFeeCelo from './details/BlockDetailsBaseFeeCelo';
import BlockDetailsBlobInfo from './details/BlockDetailsBlobInfo';
import BlockDetailsZilliqaQuorumCertificate from './details/BlockDetailsZilliqaQuorumCertificate';
import type { BlockQuery } from './useBlockQuery';

const zkSyncVerificationSteps = ZKSYNC_L2_TX_BATCH_STATUSES.map(formatZkSyncL2TxnBatchStatus);

interface Props {
  query: BlockQuery;
}

const rollupFeature = config.features.rollup;

const GRID_TEMPLATE_COLUMNS = { base: 'minmax(0, 1fr)', lg: 'var(--chakra-spacing-62\\.5) minmax(0, 1fr)' };

const BlockDetails = ({ query }: Props) => {
  const router = useRouter();
  const heightOrHash = getQueryParamString(router.query.height_or_hash);
  const multichainContext = useMultichainContext();

  const { data, isPlaceholderData } = query;

  const handleExtraDataFocus = React.useCallback((event: React.FocusEvent<HTMLTextAreaElement>) => {
    event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  }, []);

  if (!data) {
    return null;
  }

  const { totalReward, staticReward, burntFees, txFees } = getBlockReward(data);

  const validatorTitle = getNetworkValidatorTitle();

  const rewardBreakDown = (() => {
    if (rollupFeature.isEnabled || totalReward.isEqualTo(ZERO) || txFees.isEqualTo(ZERO) || burntFees.isEqualTo(ZERO)) {
      return null;
    }

    if (isPlaceholderData) {
      return <Skeleton loading w="full" minW={ 0 } h="5"/>;
    }

    return (
      <Text color="text.secondary" whiteSpace="break-spaces">
        <Tooltip content="Static block reward">
          <span>{ staticReward.dividedBy(WEI).toFixed() }</span>
        </Tooltip>
        { !txFees.isEqualTo(ZERO) && (
          <>
            { space }+{ space }
            <Tooltip content="Txn fees">
              <span>{ txFees.dividedBy(WEI).toFixed() }</span>
            </Tooltip>
          </>
        ) }
        { !burntFees.isEqualTo(ZERO) && (
          <>
            { space }-{ space }
            <Tooltip content="Burnt fees">
              <span>{ burntFees.dividedBy(WEI).toFixed() }</span>
            </Tooltip>
          </>
        ) }
      </Text>
    );
  })();

  const txsNum = (() => {
    // transactions_count already counts the price updates; price_update_count is their share
    const priceUpdateCount = data.price_update_count;
    const txsCount = data.transactions_count;
    if (txsCount == null) {
      return <span>—</span>;
    }
    const blockTxsNum = (
      <Link data-touch-inline href={ route({ pathname: '/block/[height_or_hash]', query: { height_or_hash: heightOrHash, tab: 'txs' } }, multichainContext) }>
        { txsCount } txn{ txsCount === 1 ? '' : 's' }
      </Link>
    );

    const blockPriceUpdatesNum = priceUpdateCount != null && priceUpdateCount > 0 ? (
      <span data-block-price-updates> including { priceUpdateCount } price update{ priceUpdateCount === 1 ? '' : 's' }</span>
    ) : null;

    const blockBlobTxsNum = (config.features.dataAvailability.isEnabled && data.blob_transactions_count) ? (
      <>
        <span> including </span>
        <Link href={ route({ pathname: '/block/[height_or_hash]', query: { height_or_hash: heightOrHash, tab: 'blob_txs' } }, multichainContext) }>
          { data.blob_transactions_count } blob txn{ data.blob_transactions_count === 1 ? '' : 's' }
        </Link>
      </>
    ) : null;

    return (
      <>
        { blockTxsNum }
        { blockPriceUpdatesNum }
        { blockBlobTxsNum }
        <span> in this block</span>
      </>
    );
  })();

  const blockTypeLabel = (() => {
    switch (data.type) {
      case 'reorg':
        return 'Reorg';
      case 'uncle':
        return 'Uncle';
      default:
        return 'Block';
    }
  })();

  const finality = data.type === 'block' ?
    <StatusPill status="success">Confirmed</StatusPill> :
    <StatusPill status="failure">{ blockTypeLabel }</StatusPill>;

  return (
    <Flex
      flexDir="column"
      rowGap={{ base: 3, lg: 4 }}
      data-block-details
      css={{
        '& dd': { display: 'flex', flexWrap: 'wrap', alignItems: 'center', overflowWrap: 'anywhere', rowGap: 1 },
        '& dd > *': { minW: 0, maxW: 'full' },
        '& a': { display: 'inline-flex', alignItems: 'center' },
        '& button, & a': { _motionReduce: { transitionProperty: 'none' } },
        '& [data-control]': { borderColor: 'border.strong', color: 'text.primary', '& svg': { color: 'text.primary' } },
        '& button[role="combobox"]': { focusVisibleRing: 'outside', focusRingColor: 'focusRing' },
        '& [data-detailed-info-label], & [data-detailed-info-label] > div > div': { minWidth: 0, overflowWrap: 'anywhere' },
        '& [data-detailed-info-value]': { overflowWrap: 'anywhere' },
        '& [data-entity]': { maxWidth: 'full', flexWrap: 'wrap' },
        '& [data-entity-link]': { maxWidth: 'full' },
        '& [data-detailed-info-value] :is(div, span).chakra-skeleton:not([data-loading])': {
          height: 'auto',
          lineHeight: 'body',
          whiteSpace: 'normal',
          overflow: 'visible',
          flexWrap: 'wrap',
        },
        '& [data-detailed-info-value] [data-scope="tooltip"][data-part="trigger"]:not(button)': {
          whiteSpace: 'normal',
          overflowWrap: 'anywhere',
          maxWidth: 'full',
        },
      }}
    >
      <Box data-block-details-card>
        <DetailCard>
          <DetailGroup>
            <DetailRow
              label={ `${ blockTypeLabel } height` }
              help="The block height of a particular block is defined as the number of blocks preceding it in the blockchain"
            >
              <Skeleton loading={ isPlaceholderData }>
                { data.height.toLocaleString() }
              </Skeleton>
              { data.height === 0 && <Text whiteSpace="pre"> - Genesis Block</Text> }
            </DetailRow>

            <DetailRow label="Status" help="Whether the block is confirmed on the canonical chain">
              <Skeleton loading={ isPlaceholderData } display="inline-flex">
                { data.is_pending_update ? <Badge>Pending</Badge> : finality }
              </Skeleton>
            </DetailRow>
            <DetailRow
              label="Timestamp"
              help="Date & time at which block was produced."
            >
              <DetailedInfoTimestamp flexWrap="wrap" timestamp={ data.timestamp } isLoading={ isPlaceholderData }/>
            </DetailRow>

            { !config.UI.views.block.hiddenFields?.miner && (
              <DetailRow
                label={ validatorTitle === 'validator' ? 'Validated by' : capitalize(validatorTitle) }
                help="A block producer who successfully included the block onto the blockchain"
              >
                <AddressEntity
                  address={ data.miner }
                  isLoading={ isPlaceholderData }
                />
              </DetailRow>
            ) }

            <DetailRow
              label="Transactions"
              help="The number of transactions in the block"
            >
              <Skeleton loading={ isPlaceholderData }>
                { txsNum }
              </Skeleton>
            </DetailRow>

          </DetailGroup>
          <DetailGroup>
            { !config.UI.views.block.hiddenFields?.miner && validatorTitle !== 'fee recipient' && (
              <DetailRow label="Fee recipient" help="The beneficiary address in the block header">
                <AddressEntity address={ data.miner } isLoading={ isPlaceholderData }/>
              </DetailRow>
            ) }
            { !rollupFeature.isEnabled &&
            data.rewards?.some(({ type }) => type === 'Miner Reward' || type === 'Validator Reward') && !config.UI.views.block.hiddenFields?.total_reward && (
              <DetailRow
                label="Block reward"
                help={
                  `For each block, the ${ validatorTitle } is rewarded with a finite amount of ${ config.chain.currency.symbol || 'native token' }
          on top of the fees paid for all transactions in the block`
                }
              >
                <NativeCoinValue amount={ totalReward.toString() } accuracy={ 0 } loading={ isPlaceholderData } mr={ 1 }/>
                { rewardBreakDown }
              </DetailRow>
            ) }

            { typeof data.size === 'number' && (
              <DetailRow
                label="Size"
                help="Size of the block in bytes"
              >
                <Skeleton loading={ isPlaceholderData } data-size>
                  { data.size.toLocaleString() } bytes
                </Skeleton>
              </DetailRow>
            ) }

          </DetailGroup>
          <DetailGroup>
            <DetailRow
              label="Gas used"
              help="The total gas amount used in the block and its percentage of gas filled in the block"
            >
              <BlockGasUsage block={ data } loading={ isPlaceholderData }/>
            </DetailRow>

            <DetailRow
              label="Gas limit"
              help="Total gas limit provided by all transactions in the block"
            >
              <Skeleton loading={ isPlaceholderData }>
                { BigNumber(data.gas_limit).toFormat() }
              </Skeleton>
            </DetailRow>

            { data.base_fee_per_gas && (
              <DetailRow
                label="Base fee per gas"
                help="Minimum fee required per unit of gas. Fee adjusts based on network congestion"
              >
                <GasPriceValue
                  amount={ data.base_fee_per_gas }
                  loading={ isPlaceholderData }
                />
              </DetailRow>
            ) }

            { !config.UI.views.block.hiddenFields?.burnt_fees && data.burnt_fees != null && (
              <DetailRow
                label="Burnt fees"
                help={
                  `Amount of ${ config.chain.currency.symbol || 'native token' } burned from transactions included in the block.
              Equals Block Base Fee per Gas * Gas Used`
                }
              >
                <NativeCoinValue
                  amount={ burntFees.toString() }
                  accuracy={ 0 }
                  loading={ isPlaceholderData }
                  startElement={ <IconSvg name="flame" boxSize={ 5 } mr={{ base: 1, lg: 2 }} color="icon.primary" isLoading={ isPlaceholderData }/> }
                  mr={ 4 }
                />
                { !txFees.isEqualTo(ZERO) && (
                  <Tooltip content="Burnt fees / Txn fees * 100%">
                    <Utilization
                      css={{ '& .chakra-skeleton': { color: 'positive' }, '& .chakra-skeleton > div > div': { bg: 'positive' } }}
                      value={ burntFees.dividedBy(txFees).toNumber() }
                      isLoading={ isPlaceholderData }
                    />
                  </Tooltip>
                ) }
              </DetailRow>
            ) }

          </DetailGroup>
        </DetailCard>
      </Box>

      <ExpandCard hint="The fields this block carries beyond the ones the overview shows">
        <DetailGroup>
          <DetailRow
            label="Hash"
            help="The hash identifying this block"
          >
            <Flex alignItems="center" flexWrap="nowrap" minW={ 0 } w="100%">
              <Box overflow="hidden" data-hash>
                <HashStringShortenDynamic hash={ data.hash }/>
              </Box>
              <CopyToClipboard text={ data.hash } isLoading={ isPlaceholderData }/>
            </Flex>
          </DetailRow>

          { data.height > 0 && (
            <DetailRow label="Parent hash" help="The hash of the block from which this block was generated">
              <Flex alignItems="center" flexWrap="nowrap" minW={ 0 } w="100%">
                <Link
                  href={ route({ pathname: '/block/[height_or_hash]', query: { height_or_hash: String(data.height - 1) } }, multichainContext) }
                  overflow="hidden"
                  whiteSpace="nowrap"
                >
                  <HashStringShortenDynamic
                    hash={ data.parent_hash }
                  />
                </Link>
                <CopyToClipboard text={ data.parent_hash }/>
              </Flex>
            </DetailRow>
          ) }
          { data.state_root && (
            <DetailRow label="State root" help="The root hash of the state after this block">
              <Flex align="center" gap={ 1 }>
                <Box overflowWrap="anywhere">{ data.state_root }</Box>
                <CopyToClipboard text={ data.state_root }/>
              </Flex>
            </DetailRow>
          ) }
          { !config.UI.views.block.hiddenFields?.nonce && (
            <DetailRow label="Nonce" help="Block nonce is a value used during mining to demonstrate proof of work for a block">
              { data.nonce }
            </DetailRow>
          ) }

          { data.difficulty && (
            <DetailRow
              label="Difficulty"
              help={ `Block difficulty for ${ validatorTitle }, used to calibrate block generation time` }
            >
              <Box overflow="hidden" data-difficulty>
                <HashStringShortenDynamic hash={ BigNumber(data.difficulty).toFormat() }/>
              </Box>
            </DetailRow>
          ) }

          { data.total_difficulty && (
            <DetailRow
              label="Total difficulty"
              help="Total difficulty of the chain until this block"
            >
              <Box overflow="hidden" data-total-difficulty>
                <HashStringShortenDynamic hash={ BigNumber(data.total_difficulty).toFormat() }/>
              </Box>
            </DetailRow>
          ) }

          { typeof data.extra_data === 'string' && (
            <DetailRow
              label="Extra data"
              help="Any data the block producer chose to include in the block, as the chain stores it"
            >
              <Skeleton loading={ isPlaceholderData } w="100%">
                <Textarea
                  data-extra-data
                  aria-label="Extra data"
                  readOnly
                  value={ data.extra_data }
                  w="100%"
                  minH="var(--chakra-spacing-30)"
                  px={ 4 }
                  py={ 3 }
                  textStyle="body"
                  fontFamily="body"
                  whiteSpace="pre-wrap"
                  wordBreak="break-all"
                  bg="bg.sunken"
                  color="text.primary"
                  borderWidth="1"
                  borderStyle="solid"
                  borderColor="border.divider"
                  borderRadius="md"
                  focusVisibleRing="outside"
                  focusRingColor="focusRing"
                  scrollMarginBlock={ 4 }
                  onFocus={ handleExtraDataFocus }
                />
              </Skeleton>
            </DetailRow>
          ) }
          { data.rewards
            ?.filter(({ type }) => type !== 'Validator Reward' && type !== 'Miner Reward')
            .map(({ type, reward }) => (
              <DetailRow
                key={ type }
                label={ type }
                help={ `Amount of distributed reward. ${ capitalize(validatorTitle) }s receive a static block reward + Tx fees + uncle fees` }
              >
                <NativeCoinValue amount={ reward.toString() } accuracy={ 0 }/>
              </DetailRow>
            ))
          }

          { typeof data.zilliqa?.view === 'number' && (
            <DetailRow
              label="View"
              help="The iteration of the consensus round in which the block was proposed"
            >
              <Skeleton loading={ isPlaceholderData }>
                { data.zilliqa.view }
              </Skeleton>
            </DetailRow>
          ) }

          { data.minimum_gas_price && (
            <DetailRow
              label="Minimum gas price"
              help="The minimum gas price a transaction should have in order to be included in this block"
            >
              <NativeCoinValue amount={ data.minimum_gas_price } units="gwei" loading={ isPlaceholderData }/>
            </DetailRow>
          ) }

          { data.priority_fee !== null && BigNumber(data.priority_fee).gt(ZERO) && (
            <DetailRow
              label="Priority fee / Tip"
              help="User-defined tips sent to validator for transaction priority/inclusion"
            >
              <NativeCoinValue amount={ data.priority_fee.toString() } accuracy={ 0 } loading={ isPlaceholderData }/>
            </DetailRow>
          ) }

          { config.features.beaconChain.isEnabled && Boolean(data.withdrawals_count) && (
            <DetailRow
              label="Withdrawals"
              help="The number of beacon withdrawals in the block"
            >
              <Skeleton loading={ isPlaceholderData }>
                <Link
                  href={ route({ pathname: '/block/[height_or_hash]', query: { height_or_hash: heightOrHash, tab: 'withdrawals' } }, multichainContext) }
                >
                  { data.withdrawals_count } withdrawal{ data.withdrawals_count === 1 ? '' : 's' }
                </Link>
              </Skeleton>
            </DetailRow>
          ) }

          { rollupFeature.isEnabled && rollupFeature.type === 'arbitrum' && data.arbitrum && (
            <DetailRow
              label={ `${ layerLabels.parent } block height` }
              help={ `The most recent ${ layerLabels.parent } block height as of this ${ layerLabels.current } block` }
            >
              <BlockEntityL1 isLoading={ isPlaceholderData } number={ data.arbitrum.l1_block_number }/>
            </DetailRow>
          ) }

          { rollupFeature.isEnabled && rollupFeature.type === 'arbitrum' && data.arbitrum && !config.UI.views.block.hiddenFields?.batch && (
            <DetailRow label="Batch" help="Batch number">
              { data.arbitrum.batch_number ?
                <BatchEntityL2 isLoading={ isPlaceholderData } number={ data.arbitrum.batch_number }/> :
                <Skeleton loading={ isPlaceholderData }>Pending</Skeleton> }
            </DetailRow>
          ) }

          { rollupFeature.isEnabled && rollupFeature.type === 'optimistic' && data.optimism && !config.UI.views.block.hiddenFields?.batch && (
            <DetailRow label="Batch" help="Batch number">
              <Flex alignItems="center" columnGap={ 3 }>
                { data.optimism.number ?
                  <BatchEntityL2 isLoading={ isPlaceholderData } number={ data.optimism.number }/> :
                  <Skeleton loading={ isPlaceholderData }>Pending</Skeleton> }
                { data.optimism.batch_data_container && (
                  <OptimisticL2TxnBatchDA
                    container={ data.optimism.batch_data_container }
                    isLoading={ isPlaceholderData }
                  />
                ) }
              </Flex>
            </DetailRow>
          ) }

          { rollupFeature.isEnabled && rollupFeature.type === 'zkSync' && data.zksync && !config.UI.views.block.hiddenFields?.batch && (
            <DetailRow label="Batch" help="Batch number">
              { data.zksync.batch_number ?
                <BatchEntityL2 isLoading={ isPlaceholderData } number={ data.zksync.batch_number }/> :
                <Skeleton loading={ isPlaceholderData }>Pending</Skeleton> }
            </DetailRow>
          ) }

          { !config.UI.views.block.hiddenFields?.L1_status && rollupFeature.isEnabled &&
            ((rollupFeature.type === 'zkSync' && data.zksync) || (rollupFeature.type === 'arbitrum' && data.arbitrum)) && (
            <DetailRow
              label="Status"
              help="Status is the short interpretation of the batch lifecycle"
            >
              { rollupFeature.type === 'zkSync' && data.zksync && (
                <VerificationSteps
                  steps={ zkSyncVerificationSteps }
                  currentStep={ formatZkSyncL2TxnBatchStatus(data.zksync.status) }
                  isLoading={ isPlaceholderData }
                />
              ) }
              { rollupFeature.type === 'arbitrum' && data.arbitrum && (
                <VerificationSteps
                  steps={ arbitrum.verificationSteps }
                  currentStep={ arbitrum.VERIFICATION_STEPS_MAP[data.arbitrum.status] }
                  currentStepPending={ arbitrum.getVerificationStepStatus(data.arbitrum) === 'pending' }
                  isLoading={ isPlaceholderData }
                />
              ) }
            </DetailRow>
          ) }

          { rollupFeature.isEnabled && rollupFeature.type === 'arbitrum' &&
            (data.arbitrum?.commitment_transaction.hash || data.arbitrum?.confirmation_transaction.hash) && (
            <>
              { data.arbitrum?.commitment_transaction.hash && (
                <DetailRow
                  label="Commitment tx"
                  help={ `${ layerLabels.parent } transaction containing this batch commitment` }
                >
                  <TxEntityL1 hash={ data.arbitrum?.commitment_transaction.hash } isLoading={ isPlaceholderData }/>
                  { data.arbitrum?.commitment_transaction.status === 'finalized' && <StatusTag type="ok" text="Finalized" ml={ 2 }/> }
                </DetailRow>
              ) }
              { data.arbitrum?.confirmation_transaction.hash && (
                <DetailRow
                  label="Confirmation tx"
                  help={ `${ layerLabels.parent } transaction containing confirmation of this batch` }
                >
                  <TxEntityL1 hash={ data.arbitrum?.confirmation_transaction.hash } isLoading={ isPlaceholderData }/>
                  { data.arbitrum?.commitment_transaction.status === 'finalized' && <StatusTag type="ok" text="Finalized" ml={ 2 }/> }
                </DetailRow>
              ) }
            </>
          ) }

          { data.bitcoin_merged_mining_header && (
            <DetailRow label="Bitcoin merged mining header" help="Merged-mining field: Bitcoin header">
              <Flex alignItems="center" flexWrap="nowrap" minW={ 0 } w="100%">
                <Box whiteSpace="nowrap" overflow="hidden">
                  <HashStringShortenDynamic hash={ data.bitcoin_merged_mining_header }/>
                </Box>
                <CopyToClipboard text={ data.bitcoin_merged_mining_header }/>
              </Flex>
            </DetailRow>
          ) }

          { data.bitcoin_merged_mining_coinbase_transaction && (
            <DetailRow label="Bitcoin merged mining coinbase transaction" help="Merged-mining field: Coinbase transaction">
              <RawDataSnippet
                data={ data.bitcoin_merged_mining_coinbase_transaction }
                isLoading={ isPlaceholderData }
                showCopy={ false }
                textareaMaxHeight="var(--chakra-spacing-24)"
                w="100%"
              />
            </DetailRow>
          ) }

          { data.bitcoin_merged_mining_merkle_proof && (
            <DetailRow label="Bitcoin merged mining Merkle proof" help="Merged-mining field: Merkle proof">
              <RawDataSnippet
                data={ data.bitcoin_merged_mining_merkle_proof }
                isLoading={ isPlaceholderData }
                showCopy={ false }
                textareaMaxHeight="var(--chakra-spacing-24)"
                w="100%"
              />
            </DetailRow>
          ) }

          { data.hash_for_merged_mining && (
            <DetailRow label="Hash for merged mining" help="Merged-mining field: Rootstock block header hash">
              <Flex alignItems="center" flexWrap="nowrap" minW={ 0 } w="100%">
                <Box whiteSpace="nowrap" overflow="hidden">
                  <HashStringShortenDynamic hash={ data.hash_for_merged_mining }/>
                </Box>
                <CopyToClipboard text={ data.hash_for_merged_mining }/>
              </Flex>
            </DetailRow>
          ) }

          { rollupFeature.isEnabled && rollupFeature.type === 'arbitrum' && data.arbitrum && data.arbitrum.send_count && (
            <>
              <DetailRow
                label="Send count"
                help={ `The cumulative number of ${ layerLabels.current } to ${ layerLabels.parent } transactions as of this block` }
              >
                { data.arbitrum.send_count.toLocaleString() }
              </DetailRow>

              <DetailRow
                label="Send root"
                help={
                  `The root of the Merkle accumulator representing all ${ layerLabels.current } to ${ layerLabels.parent } transactions as of this block`
                }
              >
                { data.arbitrum.send_root }
              </DetailRow>

              <DetailRow
                label="Delayed messages"
                help={ `The number of delayed ${ layerLabels.parent } to ${ layerLabels.current } messages read as of this block` }
              >
                { data.arbitrum.delayed_messages.toLocaleString() }
              </DetailRow>
            </>
          ) }

        </DetailGroup>
        <DetailedInfo.Container
          templateColumns={ GRID_TEMPLATE_COLUMNS }
        >
          { data.celo?.base_fee && <BlockDetailsBaseFeeCelo data={ data.celo.base_fee }/> }
          { rollupFeature.isEnabled && rollupFeature.type === 'zkSync' && data.zksync &&
              <ZkSyncL2TxnBatchHashesInfo data={ data.zksync } isLoading={ isPlaceholderData }/> }

          { !isPlaceholderData && <BlockDetailsBlobInfo data={ data }/> }

          { data.zilliqa && (
            <>
              <DetailedInfo.ItemDivider/>
              <BlockDetailsZilliqaQuorumCertificate data={ data.zilliqa?.quorum_certificate }/>
              { data.zilliqa?.aggregate_quorum_certificate && (
                <>
                  <GridItem colSpan={{ base: undefined, lg: 2 }} mt={{ base: 1, lg: 2 }}/>
                  <BlockDetailsZilliqaQuorumCertificate data={ data.zilliqa?.aggregate_quorum_certificate }/>
                </>
              ) }
            </>
          ) }
        </DetailedInfo.Container>
      </ExpandCard>
    </Flex>
  );
};

export default BlockDetails;
