# Direct Vitest baseline

Captured on 4f25f04a9ff4, before e68631a7, without joined fixtures. The saved run took 2,640,440 ms (1,048,600 ms importing). Of 471 files, 55 failed. Of 2,456 cases, 2,307 passed, 85 failed, 63 skipped and one was todo.
The services class covers joined deployments, private chain, broker, contract and browser prerequisites, including sparse imports. A missing prerequisite does not guarantee success once supplied. Source locations refer to the original checkout. Paths in diagnostics are normalized.

The 85 original failures comprise 53 services, 30 test defects and 2 product failures. Repaired rows remain for historical comparison. The runner flags their recurrence as new.

## Partial joined run

On e68631a7 with the retained repairs, one private pnpm run test with NATS_SERVER_BINARY, JOINED_NEXT_TIMEOUT_SECONDS=900 and JOINED_PRIVATE_COMMENTS=1 took 983,741 ms including teardown (exit 241). Stopped Vitest as the overall task budget ran low, before the 40-minute cap. The last completed file was src/core/app-foundation/pointer-focus.test.ts. The 85 completed file summaries contain 397 run, 397 passed, 0 failed tests, 27 skipped, 0 todo. One suite failed outside the test bodies (src/app/api/flow-server-routes.test.ts, all 27 skipped). No final Vitest JSON was produced.

Four of the original failures passed in completed files. Both agentInterfaceDocumentMatchesTheKit and agentInterfaceHttpMethodsAndCookiesStayPublic passed with joined services. Both chartHistoryAndPollShareBoundedReadsAndResumeOnSuccess and chartConfirmedTradeAnnotationsKeepTheirRetryPace already passed with the direct fixture repair. The other 81 are unverified in joined mode. Separately, wallet-button.balance.test.tsx collected and passed all five cases.

## Failed tests

### `src/app/agents/interface.test.ts`

- **services** · agentInterfaceDocumentMatchesTheKit
  `Error: Joined services are required`
  missing JOINED_CONFIG_FILE family

- **services** · agentInterfaceHttpMethodsAndCookiesStayPublic
  `Error: Joined services are required`
  missing JOINED_CONFIG_FILE family

### `src/core/network/chain-dispatch.integration.test.tsx`

- **services** · actual approval hook rejects actual chain1 with zero transaction dispatch
  `HttpRequestError: HTTP request failed.`
  missing DISPATCH_TEST_RPC_URL and DISPATCH_TEST_ERC20_ARTIFACT

- **services** · swapApprovalAndAllowanceUseDeploymentSpender
  `TypeError: fetch failed`
  missing DISPATCH_TEST_RPC_URL and DISPATCH_TEST_ERC20_ARTIFACT

### `src/core/realtime/topic-snapshot.test.tsx`

Repaired and passed in isolation. A repeat failure counts as new.

- **test** · topicNotStartedWaitsForHintThenStartsEachStream
  `Error: chart: snapshot requests=2, stream awaiting live state did not settle`
  Returns a candle for the empty preceding window (topic-snapshot.test.tsx:89)

### `src/core/retry-pace.test.ts`

Repaired and passed in isolation. A repeat failure counts as new.

- **test** · chartHistoryAndPollShareBoundedReadsAndResumeOnSuccess
  `Error: Chart can't load right now`
  Replays the same candle outside the requested time range (retry-pace.test.ts:59)

- **test** · chartConfirmedTradeAnnotationsKeepTheirRetryPace
  `Error: Chart can't load right now`
  Replays the same candle outside the requested time range (retry-pace.test.ts:59)

### `src/core/wallet-sdk/client.integration.test.ts`

- **services** · real EIP-1193 account authorization, signature and transfer on isolated chain 125
  `HttpRequestError: HTTP request failed.`
  missing WALLET_TEST_RPC_URL and WALLET_TEST_ALLOW_CHAIN_MUTATION

- **services** · wrong actual fixture chain is rejected before signing
  `Error: Wrong-chain test requires a dedicated Anvil fixture and WALLET_TEST_ALLOW_CHAIN_MUTATION=1`
  missing WALLET_TEST_RPC_URL and WALLET_TEST_ALLOW_CHAIN_MUTATION

- **services** · account change before signing rejects the stale selection without dispatch
  `HttpRequestError: HTTP request failed.`
  missing WALLET_TEST_RPC_URL and WALLET_TEST_ALLOW_CHAIN_MUTATION

- **services** · chain change during awaited account lookup blocks sign and send dispatch
  `Error: Dedicated chain mutation permission required`
  missing WALLET_TEST_RPC_URL and WALLET_TEST_ALLOW_CHAIN_MUTATION

### `src/core/wallet-sdk/runtime.integration.test.tsx`

- **services** · actual activated USDL code and six decimals bind to the committed canonical head
  `Error: Actual admitted L25 network/head/deposit evidence and checksum are required; no synthetic qualification input is accepted`
  missing L25_QUALIFICATION_CONFIG_FILE and matching SHA256

- **services** · actual recipient-specific USDL transfer verifies receipt and committed balance before spendable display
  `Error: Actual admitted L25 network/head/deposit evidence and checksum are required; no synthetic qualification input is accepted`
  missing L25_QUALIFICATION_CONFIG_FILE and matching SHA256

- **services** · an actual backend-issued challenge rejects a foreign application origin or selected account before signing
  `Error: Actual admitted L25 network/head/deposit evidence and checksum are required; no synthetic qualification input is accepted`
  missing L25_QUALIFICATION_CONFIG_FILE and matching SHA256

### `src/hooks/chat/conversation-read-markers.test.ts`

- **test** · chat_qualification_paths_bind_actual_checkout
  `Error: repository marker codify.kvx not found`
  Qualification helpers still search for the retired codify.kvx marker (qualification-sources.mjs:21)

- **test** · chat_qualification_paths_reject_drift_and_escape
  `Error: repository marker codify.kvx not found`
  Qualification helpers still search for the retired codify.kvx marker (qualification-sources.mjs:21)

### `src/page-modules/create/flow-creation.test.ts`

- **services** · metadataReadFailureOffersRetryAndWayBack
  `Error: Creation deployment is required`
  missing L27_PHASE2_FIXTURE

- **services** · metadataReadsHonorCancellation
  `Error: Creation deployment is required`
  missing L27_PHASE2_FIXTURE

- **services** · creationAuthorityFailureKeepsDraftAndWayBack
  `Error: Creation deployment is required`
  missing L27_PHASE2_FIXTURE

- **services** · creatorHistoryPagingEndsAtEmptyPage
  `Error: Creation deployment is required`
  missing L27_PHASE2_FIXTURE

### `src/page-modules/live/connected-live.test.tsx`

- **services** · live_enrichment_reports_partial_coin_detail_failures_from_joined_services
  `Error: Joined launchpad services are required`
  missing JOINED_CONFIG_FILE family

### `src/page-modules/token/flow-token-trade.test.ts`

- **test** · swapTokenRowsUseServedPricesAndPropagateStatisticsOutages
  `Error: Unavailable endpoint /v2/pools`
  Replay expects the old page size and outage handling instead of 50 rows with nullable statistics (flow-token-trade.test.ts:197,218)

- **test** · swapTokenMetadataCancellationEndsTheRead
  `Error: Token trade view did not settle`
  Replay expects the old page size and outage handling instead of 50 rows with nullable statistics (flow-token-trade.test.ts:197,218)

- **services** · swapAmountUsesChainDecimalsAndRejectsUnrepresentableInput
  `TypeError: The "path" argument must be of type string or an instance of Buffer or URL. Received undefined`
  missing L26_FIXTURE_JSON and L26_RPC_URL

- **services** · marketBalancesUseTheirRpcAndRequireTheWalletHomeChain
  `TypeError: The "path" argument must be of type string or an instance of Buffer or URL. Received undefined`
  missing L26_FIXTURE_JSON and L26_RPC_URL

- **services** · expiredCoinQuoteShowsRefreshAndReadFailureEndsThePreview
  `TypeError: The "path" argument must be of type string or an instance of Buffer or URL. Received undefined`
  missing L26_FIXTURE_JSON and L26_RPC_URL

- **services** · joinedTokenReadsResolveTheIndexedCoinAndSwapInventory
  `TypeError: The "path" argument must be of type string or an instance of Buffer or URL. Received undefined`
  missing JOINED_CONFIG_FILE and JOINED_CHAIN_FILE

### `src/page-modules/token/market-production-wire.test.ts`

Repaired and passed in isolation. A repeat failure counts as new.

- **test** · production core/api market wire through the web parsers canonical candle readers accept the production page (quality "partial")
  `AssertionError: expected { error: 'Not available yet' } to deeply equal { bars: 1 }`
  Replay omits both earlier chart history windows (market-production-wire.test.ts:72)

### `src/widgets/coin/coin-layout.browser.test.ts`

- **services** · coinFirstTradeAndPhoneComposition
  `Error: Error: ENOENT: no such file or directory, open '$TMPDIR/launchpad-ui-certificates/sidiora.test.pem'`
  missing sidiora.test TLS/DNS, privileged UI-check host and standalone web build (tools/ui-check/surfaces/launchpad/prepare.mjs:10)

### `src/widgets/create/creation-purchase-preflight.test.ts`

- **test** · firstBuyIsSentUnderPublicClientLatency
  `AbiFunctionSignatureNotFoundError: Encoded function signature "0x60806040" not found on ABI.`
  RPC double cannot dispatch the deployless aggregate3 call (creation-wire.fixture.ts:238)

- **test** · changingReservesCannotLowerSubmittedMinimum
  `AbiFunctionSignatureNotFoundError: Encoded function signature "0x60806040" not found on ABI.`
  RPC double cannot dispatch the deployless aggregate3 call (creation-wire.fixture.ts:238)

- **test** · openReviewRequotesAndKeepsConsentOnlyWhenNoWorse
  `AbiFunctionSignatureNotFoundError: Encoded function signature "0x60806040" not found on ABI.`
  RPC double cannot dispatch the deployless aggregate3 call (creation-wire.fixture.ts:238)

### `src/widgets/create/creation-purchase-recovery.test.ts`

- **test** · controllerJourneyUsesRuntimeAuthorityAndCanonicalApprovals
  `InvalidInputRpcError: Missing or invalid parameters.`
  RPC double cannot dispatch the deployless aggregate3 call (creation-wire.fixture.ts:238)

- **test** · purchaseRecoveryPersistsHashAcrossInterruptedReconciliation
  `InvalidInputRpcError: Missing or invalid parameters.`
  RPC double cannot dispatch the deployless aggregate3 call (creation-wire.fixture.ts:238)

- **test** · purchaseRecoveryRejectsHostileTransactionAndScope
  `InvalidInputRpcError: Missing or invalid parameters.`
  RPC double cannot dispatch the deployless aggregate3 call (creation-wire.fixture.ts:238)

- **test** · purchaseHashPersistenceFailureKeepsRestartFence
  `InvalidInputRpcError: Missing or invalid parameters.`
  RPC double cannot dispatch the deployless aggregate3 call (creation-wire.fixture.ts:238)

- **test** · purchaseRecoveryControlReopensAndVerifies
  `InvalidInputRpcError: Missing or invalid parameters.`
  RPC double cannot dispatch the deployless aggregate3 call (creation-wire.fixture.ts:238)

### `src/widgets/create/native-creation-approval.test.ts`

- **test** · nativeClientSpenderCreationAndFirstBuy
  `InvalidInputRpcError: Missing or invalid parameters.`
  RPC double cannot dispatch the deployless aggregate3 call (creation-wire.fixture.ts:238)

### `src/widgets/explore/default-preset.test.tsx`

- **services** · emptyPresetsExplainTheirListsAndOfferTheNextAction
  `Error: Discovery services are required`
  missing JOINED_CONFIG_FILE family

### `src/widgets/explore/explore-wire.render.test.tsx`

Repaired and passed in isolation. A repeat failure counts as new.

- **test** · explore rows from the recorded 2.2.0 v2 reads renders market cap, traders, transactions and the window-change reasons in the table
  `AssertionError: expected 'Trending coinsCoinLast 24h24 hour pri…' not to match /not available yet/`
  Checks chart fallback text even though only statistics are recorded (explore-wire.render.test.tsx:98)

### `src/widgets/home/home-panel-state.test.tsx`

- **test** · column header layout gives the visually hidden grip hint a positioned ancestor inside the column
  `TypeError: Cannot read properties of null (reading '_location')`
  Closes the shared DOM before later layout cases (home-panel-state.test.tsx:346)

- **test** · column tab rows never clip a control Trending: ranking words on a rule and ONE window menu with every change window, driving the same statistics window
  `TypeError: Cannot read properties of null (reading '_location')`
  Closes the shared DOM before later layout cases (home-panel-state.test.tsx:346)

- **test** · column tab rows never clip a control Trending: ranking words and the window menu share one line from 1280 and the words scroll beside a pinned menu below
  `TypeError: Cannot read properties of null (reading '_location')`
  Closes the shared DOM before later layout cases (home-panel-state.test.tsx:346)

- **test** · column tab rows never clip a control Screener: the risk legend button is the info icon with an accessible label, not a bare letter
  `TypeError: Cannot read properties of null (reading '_location')`
  Closes the shared DOM before later layout cases (home-panel-state.test.tsx:346)

- **test** · dashboard board fills the width with its columns and makes overflow usable sizes every column slot from the board, shows a surface-2 scroll rail only on overflow, and pages by one column
  `TypeError: Cannot read properties of null (reading '_location')`
  Closes the shared DOM before later layout cases (home-panel-state.test.tsx:346)

- **test** · home below lg starts with coins renders the feed, not the board or a widget switcher, at 768 and 390; the board from 1024
  `TypeError: Cannot read properties of null (reading '_location')`
  Closes the shared DOM before later layout cases (home-panel-state.test.tsx:346)

- **test** · home below lg starts with coins homeDiscoveryTabsKeepReadFailuresAndKeyboardNavigation
  `TypeError: Cannot read properties of null (reading '_location')`
  Closes the shared DOM before later layout cases (home-panel-state.test.tsx:346)

### `src/widgets/meta-ag/connected-journeys.test.tsx`

- **services** · advanced deployment and funded lifecycle use real chain125 contracts
  `Error: L28_CHAIN_FIXTURE_JSON must select a funded, serial-admitted private advanced deployment; missing contract authority is a qualification blocker`
  missing L28_CHAIN_FIXTURE_JSON and digest

### `src/widgets/meta-ag/oracle-publication.test.ts`

- **services** · oraclePublicationsRecoverAfterCanonicalReorganization
  `Error: Owned creation authority is required`
  missing L27_PHASE2_FIXTURE

### `src/widgets/terminal/right-rail/position-pagination-storage.test.ts`

- **product** · positionPaginationFindsPageTwoAndStops
  `AssertionError: expected [ '/v3/me/portfolio?limit=50', …(2) ] to deeply equal [ '/v3/me/portfolio?limit=50', …(1) ]`
  Portfolio effect fetches another cursor even after finding the position (src/widgets/profile/portfolio-transport.ts:291)

- **product** · positionPaginationStopsOnPageOne
  `AssertionError: expected [ '/v3/me/portfolio?limit=50', …(1) ] to deeply equal [ '/v3/me/portfolio?limit=50' ]`
  Portfolio effect fetches another cursor even after finding the position (src/widgets/profile/portfolio-transport.ts:291)

### `src/widgets/trading/candle-merge-across-day.test.ts`

- **services** · historyAndTopicKeepFeedDrawingNewerRevisionsAcrossDay
  `Error: Expected candle configuration value`
  missing JOINED_CONFIG_FILE family

### `src/widgets/trading/candle-merge-content.test.ts`

- **services** · historyAndTopicKeepFeedDrawingNewerRevisions
  `Error: Expected candle configuration value`
  missing JOINED_CONFIG_FILE family

### `src/widgets/trading/chart-datafeed-reconnect.test.ts`

- **services** · chartReturnsToLiveAfterACloseFromTheFarSide
  `Error: Missing chart service field`
  missing JOINED_CONFIG_FILE family

- **services** · chartKeepsTryingPastFiveFailedStarts
  `Error: Missing chart service field`
  missing JOINED_CONFIG_FILE family

- **services** · chartStartsAgainWhenThePageIsVisibleAgain
  `Error: Missing chart service field`
  missing JOINED_CONFIG_FILE family

### `src/widgets/trading/chart-datafeed-recovery.test.ts`

- **services** · real joined canonical chart recovery replays three missed actual commits, rejects a genuinely signed expired cursor and converges to authoritative history
  `Error: Missing actual joined configuration field`
  missing JOINED_CONFIG_FILE family

- **services** · real joined canonical chart recovery cancels delayed history on pool replacement and preserves values through realtime then HTTP failure
  `Error: Missing actual joined configuration field`
  missing JOINED_CONFIG_FILE family

- **services** · real joined chart adversarial revisions and confirmed annotations retains revision five when an older genuine snapshot arrives after newer history and reconciles markers
  `Error: Missing actual joined configuration field`
  missing JOINED_CONFIG_FILE family

- **services** · actual browser chart fallback interactions keyboard and touch inspect exact canonical values while the vendor script is unavailable
  `Error: Missing actual joined configuration field`
  missing JOINED_CONFIG_FILE family

### `src/widgets/trading/chart-liveness.test.ts`

- **services** · idleCandleRemainsLiveWithHeartbeats
  `Error: Missing chart service field`
  missing JOINED_CONFIG_FILE family

- **services** · candleDeliveryRenewsLivenessWithoutHeartbeats
  `Error: Missing chart service field`
  missing JOINED_CONFIG_FILE family

- **services** · heartbeatWaitsForReplayCheckpoint
  `Error: Missing chart service field`
  missing JOINED_CONFIG_FILE family

- **services** · missingFramesReconnectAndReachCheckpoint
  `Error: Missing chart service field`
  missing JOINED_CONFIG_FILE family

- **services** · invalidCandleWatermarksRequireRecovery
  `Error: Missing chart service field`
  missing JOINED_CONFIG_FILE family

- **services** · hiddenChartSuspendsLivenessAndReleasesTimers
  `Error: Missing chart service field`
  missing JOINED_CONFIG_FILE family

- **services** · successfulPollRestoresPausedUpdates
  `Error: Missing chart service field`
  missing JOINED_CONFIG_FILE family

### `src/widgets/trading/chart-trade-reads.test.ts`

- **services** · chartReadsTradesOnceWhileNothingChanges
  `Error: Expected chart configuration value`
  missing JOINED_CONFIG_FILE family

- **services** · chartPublishesOnlyChangedViews
  `Error: Expected chart configuration value`
  missing JOINED_CONFIG_FILE family

### `src/widgets/trading/coin-not-found-traffic.test.tsx`

Repaired and passed in isolation. A repeat failure counts as new.

- **test** · coin page for an unknown address against a real origin renders "Coin not found" and never polls /v2/snapshots or anything else once the 404 verdict is in
  `AssertionError: expected [ …(2) ] to have a length of 1 but got 2`
  RPC double returns a flat registry entry for a batched call (coin-not-found-traffic.test.tsx:57)

### `src/widgets/trading/token-market-layout.chart-staleness.test.tsx`

Repaired and passed in isolation. A repeat failure counts as new.

- **test** · coin page chart staleness coinPagePassesSnapshotStalenessToChart
  `AssertionError: expected undefined to be defined`
  Mocks away the dynamic chart before the spy runs (token-market-layout.chart-staleness.test.tsx:28)

### `src/widgets/trading/trade-data-recovery.test.ts`

Repaired and passed in isolation. A repeat failure counts as new.

- **test** · candleWindowPaginatesPansCorrectsAndRecovers
  `Error: STACK_TRACE_ERROR`
  Repeated full-store scans in the fixture exhaust the 60 s test budget (trade-data-recovery.test.ts:173 (60,000 ms))

### `src/widgets/trading/transaction-controls/receipt-recovery-native-runner.test.ts`

Repaired and passed in isolation. A repeat failure counts as new.

- **test** · closedRecoveryReopensPersistedAttemptsWithoutLeakingReaders
  `AssertionError: expected 5 to be less than or equal to 4`
  Equates parallel RPC order and count with scheduler slots (receipt-recovery-native-runner.test.ts:485,532)

- **test** · everyReceiptAndReplacementProvenanceReadCancelsItsTransport
  `AssertionError: expected [ 'eth_chainId', …(12) ] to deeply equal [ 'eth_chainId', …(13) ]`
  Equates parallel RPC order and count with scheduler slots (receipt-recovery-native-runner.test.ts:485,532)

### `src/widgets/trading/transaction-controls/surface-authority.test.ts`

- **services** · chainTradeProviderAcceptsSurfaceRuntime
  `Error: ENOENT: no such file or directory, open 'contracts/launchpad/artifacts/contracts/meta-ag/proxy/ERC1967Proxy.sol/ERC1967Proxy.json'`
  missing compiled contracts/launchpad/artifacts

- **services** · chainTradeProviderRejectsProxyCodeAtSurfaceRole
  `Error: ENOENT: no such file or directory, open 'contracts/launchpad/artifacts/contracts/meta-ag/proxy/ERC1967Proxy.sol/ERC1967Proxy.json'`
  missing compiled contracts/launchpad/artifacts

### `src/widgets/trading/transaction-controls/trade-journey.integration.test.tsx`

- **services** · funded real chain125 quote, zero-reset approvals, receipt recovery, actual swap completion and changed-action cancellation
  `Error: Bound actual chain125 deployment fixture required`
  missing L26_FIXTURE_JSON, matching SHA256, L26_RPC_URL and L26_ZERO_RESET_ARTIFACT

- **services** · tradeUsesDeploymentSpenderAndRouterTargets
  `Error: Bound actual chain125 deployment fixture required`
  missing L26_FIXTURE_JSON, matching SHA256, L26_RPC_URL and L26_ZERO_RESET_ARTIFACT

### `src/widgets/trading/transaction-controls/trade-submit-recovery.test.tsx`

- **services** · walletRefusalPreservesTradeAndExpiredQuoteRequestsOnePrice
  `TypeError: The "path" argument must be of type string or an instance of Buffer or URL. Received undefined`
  missing L26_FIXTURE_JSON and L26_RPC_URL

### `src/widgets/trading/udf-datafeed.hidden-headers.test.ts`

- **services** · markersLoadWhenTheBrowserHidesAnswerHeaders
  `Error: Chart configuration value required`
  missing JOINED_CONFIG_FILE family

- **services** · markersRejectAnotherSchemaOncePerChartContext
  `Error: Chart configuration value required`
  missing JOINED_CONFIG_FILE family

- **services** · candlesLoadWhenTheBrowserHidesAnswerHeaders
  `Error: Chart configuration value required`
  missing JOINED_CONFIG_FILE family

- **services** · candlesRejectAnotherSchemaWithoutRepeatingTheRead
  `Error: Chart configuration value required`
  missing JOINED_CONFIG_FILE family

- **services** · candleStatsDecodeHistoryWithoutASchemaHeader
  `Error: Chart configuration value required`
  missing JOINED_CONFIG_FILE family

- **services** · candleStatsRejectAnExplicitlyIncompatibleSchema
  `Error: Chart configuration value required`
  missing JOINED_CONFIG_FILE family

## Additional setup or collection failures (excluded from the 85)

### `src/app/api/flow-server-routes.test.ts`

- **services** · [setup or collection]
  `Joined services and chain are required`
  missing JOINED_CONFIG_FILE family

### `src/core/market/feed-retry.test.ts`

- **services** · [setup or collection]
  `Joined service configuration required`
  missing JOINED_CONFIG_FILE family

### `src/core/wallet-sdk/funding.integration.test.ts`

- **services** · [setup or collection]
  `L25 requires owned loopback Anvil port22500`
  missing WALLET_TEST_RPC_URL, L25_FIXTURE_ARTIFACTS and L25_QUALIFICATION_CONFIG_FILE

### `src/hooks/tx/use-optimistic-receipt.integration.test.tsx`

- **services** · [setup or collection]
  `Dedicated fixture mutation authorization required`
  missing WALLET_TEST_ALLOW_CHAIN_MUTATION and WALLET_TEST_RPC_URL

### `src/page-modules/chat/flow-community.test.ts`

- **services** · [setup or collection]
  `The "path" argument must be of type string or an instance of Buffer or URL. Received undefined`
  missing JOINED_CONFIG_FILE family

### `src/page-modules/create-chain/flow-chain-launch.test.ts`

- **services** · [setup or collection]
  `Prepared chain and joined services are required.`
  missing L27_PHASE2_FIXTURE and JOINED_CONFIG_FILE

### `src/page-modules/explore/flow-discovery.test.ts`

- **services** · [setup or collection]
  `Discovery services are unavailable`
  missing JOINED_CONFIG_FILE family

### `src/page-modules/profile/flow-profile.test.ts`

- **services** · [setup or collection]
  `The owned wallet chain is required`
  missing WALLET_TEST_RPC_URL and L25_QUALIFICATION_CONFIG_FILE

### `src/page-modules/profile/headings.test.tsx`

- **services** · [setup or collection]
  `Wallet chain is required`
  missing WALLET_TEST_RPC_URL

### `src/page-modules/rewards/flow-rewards.test.ts`

- **services** · [setup or collection]
  `Joined service configuration required`
  missing JOINED_CONFIG_FILE family

### `src/page-modules/rewards/headings.test.tsx`

- **services** · [setup or collection]
  `Wallet chain is required`
  missing WALLET_TEST_RPC_URL

### `src/page-modules/swap/headings.test.tsx`

- **services** · [setup or collection]
  `Wallet chain is required`
  missing WALLET_TEST_RPC_URL

### `src/shell/wallet-button.balance.test.tsx`

- **services** · [setup or collection]
  `The "path" argument must be of type string or an instance of Buffer or URL. Received undefined`
  missing L25_QUALIFICATION_CONFIG_FILE

### `src/widgets/agents/agent-connect.test.tsx`

- **services** · [setup or collection]
  `Joined services are required`
  missing JOINED_CONFIG_FILE family

### `src/widgets/agents/agents-page.test.tsx`

- **services** · [setup or collection]
  `Failed to resolve import "../../../../../../services/wallet/gateway/src/auth/did" from "src/widgets/agents/agents-gateway.fixture.ts". Does the file exist?`
  missing services/wallet/gateway/src/auth/did.ts and L25_FIXTURE_ARTIFACTS

### `src/widgets/create-chain/chain-launch-recovery.test.ts`

- **services** · [setup or collection]
  `Failed to resolve import "../../../../../../services/platform/hosted/indexer/tests/fixtures/chains_blocks.json" from "src/widgets/create-chain/chain-launch-recovery.test.ts". Does the file exist?`
  missing services/platform/hosted/indexer/tests/fixtures/chains_blocks.json

### `src/widgets/create/creation-journey.integration.test.tsx`

- **services** · [setup or collection]
  `Owned creation authority profile is required`
  missing L27_AUTHORITY_PROFILE and L27_PHASE2_FIXTURE

### `src/widgets/profile/replies-tab.test.tsx`

- **services** · [setup or collection]
  `Comment service exited: --- FAIL: TestWalletCommentsProfileReads (0.00s)`
  missing L37_PHASE2_DSN, L37_PHASE2_SCHEMA, L37_PHASE2_CANONICAL_SCHEMA and L37_PHASE2_REDIS_URL

### `src/widgets/trading/mobile-trade-cta-notice.test.tsx`

- **services** · [setup or collection]
  `The "path" argument must be of type string or an instance of Buffer or URL. Received undefined`
  missing JOINED_CONFIG_FILE family

### `src/widgets/trading/transaction-controls/swap-record-writer.test.ts`

- **services** · [setup or collection]
  `Owned loopback RPC required`
  missing L26_RPC_URL, L27_PHASE2_FIXTURE and Hardhat compiler

