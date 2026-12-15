# Contract v1 on chain 125

A star marks each indexed topic after topic zero. Numbers without units are raw IDs, enums, counts, exponents or integer multiples. See README for exceptions and omitted facts.

## perps 0x1015

|Kind|Go name|Selector or topic zero|Inputs in order|Returns|
|---|---|---|---|---|
|error|PerpsCloseSizeExceedsPosition (PerpsCloseSizeExceedsPosition)|0x1be787db|||
|error|PerpsCrossMarginOnly (PerpsCrossMarginOnly)|0x6ff920cc|||
|error|PerpsDeadlineExpired (PerpsDeadlineExpired)|0xd28988d8|||
|error|PerpsDelegatecall (PerpsDelegatecall)|0x856fe7e1|||
|error|PerpsDuplicateCloid (PerpsDuplicateCloid)|0x6298d438|||
|error|PerpsFokNotFilled (PerpsFokNotFilled)|0xc3dbe522|||
|error|PerpsInsufficientCollateral (PerpsInsufficientCollateral)|0x61997bc4|||
|error|PerpsInsufficientMargin (PerpsInsufficientMargin)|0x12b52d40|||
|error|PerpsInvalidGenesis (PerpsInvalidGenesis)|0xd06690f2|||
|error|PerpsInvalidOrderType (PerpsInvalidOrderType)|0x7be0d47b|||
|error|PerpsInvalidParams (PerpsInvalidParams)|0xc7088a37|||
|error|PerpsInvalidTimeInForce (PerpsInvalidTimeInForce)|0x47306489|||
|error|PerpsInvalidTriggerPrice (PerpsInvalidTriggerPrice)|0xd7580015|||
|error|PerpsLeverageTooHigh (PerpsLeverageTooHigh)|0x794b54cf|||
|error|PerpsLiquidationCooldown (PerpsLiquidationCooldown)|0x6098ef55|||
|error|PerpsLotSize (PerpsLotSize)|0x8e28a39a|||
|error|PerpsMarketDisabled (PerpsMarketDisabled)|0x386d4503|||
|error|PerpsMaxOrderValue (PerpsMaxOrderValue)|0xe9933ae1|||
|error|PerpsMinOrderValue (PerpsMinOrderValue)|0xd1d78b4f|||
|error|PerpsNoAccount (PerpsNoAccount)|0xd7b16785|||
|error|PerpsNoLiquidity (PerpsNoLiquidity)|0xef4eb50b|||
|error|PerpsNotLiquidatable (PerpsNotLiquidatable)|0xce578943|||
|error|PerpsNotOrderHolder (PerpsNotOrderHolder)|0xedef32ca|||
|error|PerpsNotPositionHolder (PerpsNotPositionHolder)|0xe59be79c|||
|error|PerpsOpenInterestCap (PerpsOpenInterestCap)|0x021901d6|||
|error|PerpsOverflow (PerpsOverflow)|0x927150ed|||
|error|PerpsPaused (PerpsPaused)|0xe0753633|||
|error|PerpsPostOnlyWouldCross (PerpsPostOnlyWouldCross)|0x096e07cd|||
|error|PerpsPriceStale (PerpsPriceStale)|0x737dedba|||
|error|PerpsReduceOnlyViolation (PerpsReduceOnlyViolation)|0x8adbf151|||
|error|PerpsSelfTransfer (PerpsSelfTransfer)|0x98bc8e6a|||
|error|PerpsSlippageExceeded (PerpsSlippageExceeded)|0xb6c82773|||
|error|PerpsStaticCall (PerpsStaticCall)|0x32a35088|||
|error|PerpsTickSize (PerpsTickSize)|0x73f775c1|||
|error|PerpsTokenTransferFailed (PerpsTokenTransferFailed)|0x6fdbf101|||
|error|PerpsTooManyOpenOrders (PerpsTooManyOpenOrders)|0xfc1f0263|||
|error|PerpsTriggerNotReached (PerpsTriggerNotReached)|0xc6298dab|||
|error|PerpsUnauthorized (PerpsUnauthorized)|0xf73dc939|||
|error|PerpsUnknownMarket (PerpsUnknownMarket)|0x65644af8|||
|error|PerpsUnknownOrder (PerpsUnknownOrder)|0x1930eff6|||
|error|PerpsUnknownPosition (PerpsUnknownPosition)|0x6dcd3d95|||
|error|PerpsUnsupportedCollateral (PerpsUnsupportedCollateral)|0x0a8b8f76|||
|error|PerpsZeroAddress (PerpsZeroAddress)|0xd6d30277|||
|error|PerpsZeroAmount (PerpsZeroAmount)|0x811bd7a1|||
|event|ADLExecuted (ADLExecuted)|0x74df6d57414ee1a093b99093b66c1ae817836a0bafcf618b025aceaf6c9169cf|\*positionId uint256, deleveragedSizeUsd uint256 [USD18]||
|event|ADLMatched (ADLMatched)|0x361fdec036d81be42e6ea793141dcf1b606e639f5d8da329aa5653c2e5752ac7|\*marketId uint256, \*positionId uint256, \*account address, sizeUsd uint256 [USD18], price uint256 [price18], rankScore uint256 [ratio18]||
|event|BackstopLiquidation (BackstopLiquidation)|0xc310b34ebeb9d75b798bbbc4e9761cca8dcf1012df990234a364daf73a9bed9d|\*account address, \*marketId uint256, sizeUsd uint256 [USD18], markPrice uint256 [price18], marginTakenUsd uint256 [USD18]||
|event|CollateralDeposited (CollateralDeposited)|0xf4d587c98d234ca4d147061e6b5167e7f41ee17f11562a9f0b49570abece859e|\*account address, amount uint256 [USDL6], newBalance uint256 [USDL6]||
|event|CollateralTransferred (CollateralTransferred)|0x4b483fbdbe44e7192bad7366e354aa164b27d131f15b3003dcd2dbe41f45840e|\*from address, \*to address, amount uint256 [USDL6]||
|event|CollateralWithdrawn (CollateralWithdrawn)|0xdaed309a628faec6cab72194019e2a1a34e890ca9bf9be99788992dd54692819|\*account address, amount uint256 [USDL6], newBalance uint256 [USDL6]||
|event|FeeCollected (FeeCollected)|0x1adc7612b2dce4d38dedb850a0d614339ed68967b5dfff223d531181aba19b1e|\*positionId uint256, \*user address, \*marketId uint256, feeType uint8, feeUsd uint256 [USD18], feeTokens uint256 [USDL6], token address||
|event|Fill (Fill)|0x6d460a88566a943347fae69fd7812f08443707f55d0ae74499e94ee98104e5bb|\*marketId uint256, \*makerOrderId uint256, \*takerOrderId uint256, maker address, taker address, takerIsLong bool, price uint256 [price18], sizeUsd uint256 [USD18], makerFeeUsd int256 [USD18], takerFeeUsd uint256 [USD18]||
|event|FundingRateUpdated (FundingRateUpdated)|0x079b6d18f01c7f924fc54d193fe6462e58db75bb058d1d41581bd1f04019c22a|\*marketId uint256, newRatePerSecond int256 [per s ratio18], fundingRate24h int256 [daily ratio18]||
|event|FundingSettled (FundingSettled)|0x0210a517480088538b0ca214ab356af4a544bdf480dad3a30bc1f4e3fa965f6f|\*marketId uint256, fundingRate int256 [hourly ratio18], longPayment int256 [USD18], shortPayment int256 [USD18]||
|event|InsuranceContribution (InsuranceContribution)|0x1595f29e3a7fc8920a33679390a12ffa7b022b3be7638300986fc040413b6784|\*token address, amount uint256 [USDL6], source uint8||
|event|InsuranceDraw (InsuranceDraw)|0x41102695c5747c1a2103ca485e3fb81cd66828eba4b3f71b7954b83cc7ba98da|\*marketId uint256, amount uint256 [USDL6], newBalance uint256 [USDL6]||
|event|Liquidation (Liquidation)|0x52af4f7bedc94d7c3acb731423eb48e0d79237ea8d43c54e1639a5701e81ba4d|\*positionId uint256, \*user address, \*marketId uint256, liquidationPrice uint256 [price18], penalty uint256 [USD18], keeper address||
|event|MarkPriceUpdated (MarkPriceUpdated)|0x7d3b7126da57b3264d16515150cec087c2c3ffca5bfa7e0d06ec2bd49bf50eeb|\*marketId uint256, markPrice uint256 [price18], indexPrice uint256 [price18], midPrice uint256 [price18]||
|event|OpenInterestChanged (OpenInterestChanged)|0x04258fe4f35075ca913887cd68726c79a128cb0decb6676408366ed331500020|\*marketId uint256, longOI uint256 [marked USD18], shortOI uint256 [marked USD18], deltaUsd uint256 [USD18], isIncrease bool||
|event|OrderCancelled (OrderCancelled)|0xc0362da6f2ff36b382b34aec0814f6b3cdf89f5ef282a1d1f114d0c0b036d596|\*orderId uint256, \*user address||
|event|OrderExecuted (OrderExecuted)|0xc91e7dfc399621d0ecf4ceada07d0bc5f1c29dd5a8911478baf90d86489f2f81|\*orderId uint256, \*positionId uint256, executionPrice uint256 [price18]||
|event|OrderExpired (OrderExpired)|0x795bce27c5ada1127ff0f376d1867477e3e67bfafda5931c1a00dd07c819eeb0|\*orderId uint256, \*user address, \*marketId uint256||
|event|OrderOptions (OrderOptions)|0x8beb6320dd51d6cece11be69fcc8c9dc939a7df20cb13248fe95b0018425931a|\*orderId uint256, timeInForce uint8, reduceOnly bool, limitPrice uint256 [price18], acceptablePrice uint256 [price18], deadline uint64 [Unix s], cloid bytes16||
|event|OrderPlaced (OrderPlaced)|0xc287284afa96b84a04a018a681cfbd788864dbcb99125f0c4779c371634fc3b1|\*orderId uint256, \*user address, \*marketId uint256, orderType uint8, isLong bool, triggerPrice uint256 [price18], sizeUsd uint256 [USD18]||
|event|OrderTriggered (OrderTriggered)|0xd561c9eb3e845ee0db0965bebd01ad111bf9bf06e8965bb618375e3c17e4781b|\*orderId uint256, \*marketId uint256, markPrice uint256 [price18]||
|event|PositionClosed (PositionClosed)|0x1ebd5cdb6e99c3faad52065545129e201c5d9edfeb96808d9f500baa6a591508|\*positionId uint256, \*user address, \*marketId uint256, closedSizeUsd uint256 [USD18], exitPrice uint256 [price18], realizedPnl int256 [USD18], isFullClose bool||
|event|PositionEntryPriceChanged (PositionEntryPriceChanged)|0xceb086399e5a4ac4b111ff004cbd0ac4b41c6ca482d86509df53f5887f6abbb4|\*positionId uint256, oldEntryPrice uint256 [price18], newEntryPrice uint256 [price18]||
|event|PositionFundingApplied (PositionFundingApplied)|0x04481abd445ea69241517e66b0c03daed18178cd73c042aad43367649d968961|\*positionId uint256, \*user address, \*marketId uint256, fundingPaymentUsd int256 [USD18], newCollateralUsd uint256 [USD18], newCollateralAmount uint256 [USDL6]||
|event|PositionModified (PositionModified)|0x12ed34ae91236fb4c0b9f1bb3e9301ba4e2ed45f3ae77b32fd19420b7793b7f7|\*positionId uint256, newSizeUsd uint256 [USD18], newCollateralUsd uint256 [USD18], newCollateralAmount uint256 [USDL6]||
|event|PositionOpened (PositionOpened)|0x79529707ccb70a3b8fc904e66aa412b72239eda11f81a8150389703d255daee4|\*positionId uint256, \*user address, \*marketId uint256, isLong bool, sizeUsd uint256 [USD18], leverage uint256 [ratio18], entryPrice uint256 [price18], collateralToken address, collateralAmount uint256 [USDL6]||
|event|PositionTpSlSet (PositionTpSlSet)|0x8ae8f45143ae1c1843a09ade019a00cf391d598df35140ae2d257be798ba3418|\*positionId uint256, takeProfitPrice uint256 [price18], stopLossPrice uint256 [price18]||
|event|TradeSettled (TradeSettled)|0x5388fd53f51aad820b2b7d94022ebebcf83fa3895e7a58036a83836d520ba52f|\*positionId uint256, \*user address, \*marketId uint256, tradeType uint8, sizeUsd uint256 [USD18], executionPrice uint256 [price18], grossPnl int256 [USD18], totalFeesUsd uint256 [USD18], fundingPaidUsd int256 [USD18], netPayoutTokens uint256 [USDL6]||
|event|VaultCreated (VaultCreated)|0x5d9c31ffa0fecffd7cf379989a3c7af252f0335e0d2a1320b55245912c781f53|\*user address, \*vault address||
|event|VaultDeficit (VaultDeficit)|0x8d9ba7e870350f8b9c340f5313fb04e3cc820e91439be2098d8ee13af472a532|\*token address, deficit uint256 [USDL6]||
|function|AddCollateral (addCollateral)|0xa8f35adf|positionId uint256, amount uint256 [USDL6]||
|function|AddSize (addSize)|0x8347a72f|positionId uint256, additionalCollateral uint256 [USDL6], leverage uint256 [ratio18]||
|function|CancelByCloid (cancelByCloid)|0x51ba46e1|marketId uint256, cloid bytes16||
|function|CancelOrder (cancelOrder)|0x514fcac7|orderId uint256||
|function|CheckLiquidatable (checkLiquidatable)|0x3e129715|positionId uint256|liquidatable bool, marginBps uint256 [bp]|
|function|ClosePosition (closePosition)|0xa126d601|positionId uint256||
|function|ClosePositionWithParams (closePositionWithParams)|0xb2438d47|positionId uint256, closeSizeUsd uint256 [USD18], acceptablePrice uint256 [price18], deadline uint64 [Unix s]||
|function|CreateVault (createVault)|0x5d12928b||vault address|
|function|Deposit (deposit)|0x47e7ef24|token address, amount uint256 [USDL6]||
|function|EmergencyWithdraw (emergencyWithdraw)|0x6ff1c9bc|token address||
|function|ExecuteOrder (executeOrder)|0x94f61134|orderId uint256|positionId uint256|
|function|GetADLRank (getADLRank)|0x0c71b6ba|positionId uint256|rankScore uint256 [ratio18], profitable bool|
|function|GetAccount (getAccount)|0xfbcbc0f1|account address|state tuple(collateral uint256 [USDL6], equityUsd int256 [USD18], initialMarginUsd uint256 [USD18], maintenanceMarginUsd uint256 [USD18], withdrawable uint256 [USDL6], feeTier uint8, volume14dUsd uint256 [USD18], positionCount uint256, openOrderCount uint256)|
|function|GetAccountSummary (getAccountSummary)|0x43ad2977|token address|summary tuple(idle uint256 [USDL6], totalLocked uint256 [USDL6], positionCount uint256)|
|function|GetAccountSummaryFor (getAccountSummary)|0x65d53f6c|account address, token address|summary tuple(idle uint256 [USDL6], totalLocked uint256 [USDL6], positionCount uint256)|
|function|GetActiveMarketIds (getActiveMarketIds)|0xbd243ff3||marketIds uint256[]|
|function|GetBalance (getBalance)|0xd4fac45d|account address, token address|balance uint256 [USDL6]|
|function|GetBalanceFor (getBalance)|0xf8b2cb4f|token address|balance uint256 [USDL6]|
|function|GetCurrentFundingRate (getCurrentFundingRate)|0x8c1b753a|marketId uint256|ratePerSecond int256 [per s ratio18]|
|function|GetFeeTier (getFeeTier)|0x3f86c3e6|account address|tier uint8, takerFeePpm uint256 [ppm], makerFeePpm int256 [ppm], volume14dUsd uint256 [USD18]|
|function|GetFees (getFees)|0xdb8d55f1||takerFeePpm uint256 [ppm], makerFeePpm uint256 [ppm], liquidationFeePpm uint256 [ppm], insuranceSharePpm uint256 [ppm]|
|function|GetFundingDetails (getFundingDetails)|0x0b45ba25|marketId uint256|cumulativeFundingPerUnit int256 [USD/base18], lastSettleTime uint256 [Unix s], lastHourlyRate int256 [hourly ratio18], premiumSampleSum int256 [sum ratio18], premiumSampleCount uint256|
|function|GetFundingState (getFundingState)|0xb4acb042|marketId uint256|cumulativeLong int256 [USD/base18], cumulativeShort int256 [USD/base18], lastUpdate uint256 [Unix s], ratePerSecond int256 [per s ratio18]|
|function|GetInsuranceBalance (getInsuranceBalance)|0x637b93ed|token address|balance uint256 [USDL6]|
|function|GetLiquidationPrice (getLiquidationPrice)|0x2c854f23|positionId uint256|liquidationPrice uint256 [price18]|
|function|GetLockedBalance (getLockedBalance)|0xc4086893|token address|locked uint256 [USDL6]|
|function|GetLockedBalanceFor (getLockedBalance)|0xc736887e|account address, token address|locked uint256 [USDL6]|
|function|GetMarginMode (getMarginMode)|0x3ca0c5c5||mode uint8|
|function|GetMarginModeFor (getMarginMode)|0xb71d031c|account address|mode uint8|
|function|GetMarginTiers (getMarginTiers)|0x15174813|marketId uint256|tiers tuple[](lowerBoundUsd uint256 [USD18], maxLeverage uint256, maintenanceBps uint256 [bp], deductionUsd uint256 [USD18])|
|function|GetMarkPrice (getMarkPrice)|0x5af3d061|marketId uint256|markPrice uint256 [price18]|
|function|GetMarkPriceDetails (getMarkPriceDetails)|0xb9cd3949|marketId uint256|markPrice uint256 [price18], indexPrice uint256 [price18], midPrice uint256 [price18], fresh bool|
|function|GetMarket (getMarket)|0xeb44fdd3|marketId uint256|name string, symbol string, maxLeverage uint256, maintenanceMarginBps uint256 [bp], maxOpenInterest uint256 [USD18], enabled bool|
|function|GetMarketConfig (getMarketConfig)|0x3bdd5d81|marketId uint256|config tuple(marketId uint256, symbol string, name string, oracleSymbol string, szDecimals uint8, pxDecimals uint8, tickSize uint256 [price18], lotSize uint256 [base18], maxLeverage uint256, tierClass uint8, impactNotionalUsd uint256 [USD18], oiCapUsd uint256 [USD18], fundingCapPpmPerHour uint256 [ppm], enabled bool, listedAt uint64 [Unix s])|
|function|GetOpenInterest (getOpenInterest)|0x1b3ee0f1|marketId uint256|longOI uint256 [marked USD18], shortOI uint256 [marked USD18]|
|function|GetOrder (getOrder)|0xd09ef241|orderId uint256|user address, marketId uint256, isLong bool, orderType uint8, triggerPrice uint256 [price18], limitPrice uint256 [price18], sizeUsd uint256 [USD18], leverage uint256 [ratio18], collateralToken address, collateralAmount uint256 [USDL6], active bool|
|function|GetOrderDetails (getOrderDetails)|0xec7dd7bb|orderId uint256|details tuple(orderId uint256, user address, marketId uint256, isLong bool, orderType uint8, timeInForce uint8, status uint8, reduceOnly bool, limitPrice uint256 [price18], triggerPrice uint256 [price18], acceptablePrice uint256 [price18], sizeUsd uint256 [USD18], sizeBase uint256 [base18], filledBase uint256 [base18], leverage uint256 [ratio18], deadline uint64 [Unix s], cloid bytes16, sequence uint64)|
|function|GetPosition (getPosition)|0xeb02c301|positionId uint256|user address, marketId uint256, isLong bool, sizeUsd uint256 [USD18], collateralUsd uint256 [USD18], collateralToken address, collateralAmount uint256 [USDL6], entryPrice uint256 [price18], timestamp uint256 [Unix s], active bool|
|function|GetPositionDetails (getPositionDetails)|0x9ecceb5e|positionId uint256|details tuple(positionId uint256, user address, marketId uint256, isLong bool, sizeBase uint256 [base18], sizeUsdAtMark uint256 [marked USD18], entryPrice uint256 [price18], leverage uint256 [ratio18], unrealizedPnlUsd int256 [USD18], fundingOwedUsd int256 [USD18], liquidationPrice uint256 [price18], takeProfitPrice uint256 [price18], stopLossPrice uint256 [price18], openedAt uint256 [Unix s])|
|function|GetPositionFunding (getPositionFunding)|0xed08f9dc|positionId uint256|fundingOwedUsd int256 [USD18]|
|function|GetPositionMargin (getPositionMargin)|0x91445f94|positionId uint256|margin tuple(token address, lockedAmount uint256 [USDL6], marketId uint256, isLong bool)|
|function|GetProtocolAccounts (getProtocolAccounts)|0x7c4b1e22||feeRecipient address, insuranceFund address|
|function|GetUserMarketPosition (getUserMarketPosition)|0x5c58777e|user address, marketId uint256|positionId uint256|
|function|GetUserOrderIds (getUserOrderIds)|0xec641a1d|user address|orderIds uint256[]|
|function|GetUserPositionIds (getUserPositionIds)|0xeddf7570|user address|positionIds uint256[]|
|function|GetVault (getVault)|0x0eb9af38|user address|vault address|
|function|IsMarketActive (isMarketActive)|0xf849f69e|marketId uint256|active bool|
|function|Liquidate (liquidate)|0x415f1240|positionId uint256||
|function|OpenPosition (openPosition)|0x6d055f06|marketId uint256, collateralToken address, collateralAmount uint256 [USDL6], leverage uint256 [ratio18], isLong bool|positionId uint256|
|function|PartialClose (partialClose)|0xeaa6185c|positionId uint256, closeSizeUsd uint256 [USD18]||
|function|PlaceLimitOrder (placeLimitOrder)|0x569e792e|marketId uint256, isLong bool, triggerPrice uint256 [price18], sizeUsd uint256 [USD18], leverage uint256 [ratio18], collateralToken address, collateralAmount uint256 [USDL6]|orderId uint256|
|function|PlaceOrder (placeOrder)|0x07a59faa|p tuple(marketId uint256, isLong bool, orderType uint8, timeInForce uint8, sizeUsd uint256 [USD18], leverage uint256 [ratio18], limitPrice uint256 [price18], triggerPrice uint256 [price18], acceptablePrice uint256 [price18], collateralAmount uint256 [USDL6], reduceOnly bool, takeProfitPrice uint256 [price18], stopLossPrice uint256 [price18], deadline uint64 [Unix s], cloid bytes16)|orderId uint256|
|function|PlaceStopLimitOrder (placeStopLimitOrder)|0xa1d442c7|marketId uint256, isLong bool, triggerPrice uint256 [price18], limitPrice uint256 [price18], sizeUsd uint256 [USD18], leverage uint256 [ratio18], collateralToken address, collateralAmount uint256 [USDL6]|orderId uint256|
|function|PlaceStopLossOrder (placeStopLossOrder)|0x1a6c35e0|positionId uint256, triggerPrice uint256 [price18]|orderId uint256|
|function|PlaceTakeProfitOrder (placeTakeProfitOrder)|0x4b10244d|positionId uint256, triggerPrice uint256 [price18]|orderId uint256|
|function|QuoteClosePosition (quoteClosePosition)|0x0c849b70|positionId uint256|quote tuple(exitPrice uint256 [price18], unrealizedPnl int256 [USD18], tradingFee uint256 [USDL6], tradingFeeUsd uint256 [USD18], fundingOwed int256 [USD18], netPnl int256 [USD18], estimatedPayout uint256 [USDL6])|
|function|QuoteMarket (quoteMarket)|0x3dc355fe|marketId uint256|quote tuple(indexPrice uint256 [price18], markPrice uint256 [price18], oracleTWAP uint256 [price18], fundingRatePerSecond int256 [per s ratio18], fundingRate24h int256 [daily ratio18], longOI uint256 [marked USD18], shortOI uint256 [marked USD18], maxLeverage uint256, maintenanceMarginBps uint256 [bp], enabled bool, priceStale bool)|
|function|QuoteOpenPosition (quoteOpenPosition)|0xa7b85d21|marketId uint256, collateralToken address, collateralAmount uint256 [USDL6], leverage uint256 [ratio18], isLong bool|quote tuple(entryPrice uint256 [price18], sizeUsd uint256 [USD18], collateralUsd uint256 [USD18], leverage uint256 [ratio18], tradingFee uint256 [USDL6], tradingFeeUsd uint256 [USD18], priceImpact uint256 [bp], liquidationPrice uint256 [price18], estimatedFunding24h int256 [USD18], maintenanceMarginBps uint256 [bp])|
|function|QuotePartialClose (quotePartialClose)|0xff05d3bc|positionId uint256, closeSizeUsd uint256 [USD18]|exitPrice uint256 [price18], closedPnl int256 [USD18], fee uint256 [USD18], estimatedPayout uint256 [USDL6]|
|function|RemoveCollateral (removeCollateral)|0x6a9b1891|positionId uint256, amount uint256 [USDL6]||
|function|SetMarginMode (setMarginMode)|0xbd5944c8|mode uint8||
|function|SetPositionTpSl (setPositionTpSl)|0x6e6958d3|positionId uint256, takeProfitPrice uint256 [price18], stopLossPrice uint256 [price18]||
|function|TopUpPosition (topUpPosition)|0x1efa1c55|positionId uint256, amount uint256 [USDL6]||
|function|TotalMarkets (totalMarkets)|0x8162486b||count uint256|
|function|TransferCollateral (transferCollateral)|0x816b1e8f|to address, amount uint256 [USDL6]||
|function|TransferMargin (transferMargin)|0xfc05c891|fromPositionId uint256, toPositionId uint256, amount uint256 [USDL6]||
|function|Withdraw (withdraw)|0xf3fef3a3|token address, amount uint256 [USDL6]||

## pricefeed 0x1020

|Kind|Go name|Selector or topic zero|Inputs in order|Returns|
|---|---|---|---|---|
|function|FeedRegisterFeedKey (registerFeedKey)|0x5d6617d9|pubKey bytes|feedAccount address|
|function|FeedRevokeFeedKey (revokeFeedKey)|0x50efc392|||
|function|FeedGetPrice (getPrice)|0xe7572230|marketId uint256| tuple(indexPrice uint256 [price18], markPrice uint256 [price18], timestampMs uint64 [Unix ms], height int64, sources uint32, fresh bool)|
|function|FeedGetPriceBySymbol (getPriceBySymbol)|0xf86f3593|symbol string| tuple(indexPrice uint256 [price18], markPrice uint256 [price18], timestampMs uint64 [Unix ms], height int64, sources uint32, fresh bool)|
|function|FeedGetPrices (getPrices)|0x09cb3a4e|marketIds uint256[]| tuple[](indexPrice uint256 [price18], markPrice uint256 [price18], timestampMs uint64 [Unix ms], height int64, sources uint32, fresh bool)|
|function|FeedGetMarket (getMarket)|0xeb44fdd3|marketId uint256| tuple(marketId uint64, symbol string, chainflowSymbol string, minPrice uint256 [price18], maxPrice uint256 [price18], enabled bool)|
|function|FeedGetMarketCount (getMarketCount)|0xfd69f3c2|| uint256|
|function|FeedMarketIdOf (marketIdOf)|0x19fa583c|symbol string| uint256|
|function|FeedGetObservation (getObservation)|0x48f83666|marketId uint256, validator address| tuple(sequence uint64, indexPrice uint256 [price18], markPrice uint256 [price18], sourceTimestampMs uint64 [Unix ms], height int64)|
|function|FeedGetFeedKey (getFeedKey)|0x2d6f477c|validator address|pubKey bytes, feedAccount address|
|function|FeedGetValidatorByFeedAccount (getValidatorByFeedAccount)|0x007eb855|feedAccount address|validator address|
|function|FeedGetParams (getParams)|0x5e615a6b|| tuple(stalenessWindowMs uint64 [ms], maxClockSkewMs uint64 [ms], minSources uint32, maxDivergenceBps uint32 [bp], maxDeviationBps uint32 [bp], maxObservationsPerSubmission uint32, maxSubmissionBytes uint32, markEmaTauMs uint64 [ms], maxMarkBasisBps uint32 [bp], maxPriceAgeMs uint64 [ms])|
|event|FeedFeedKeyRegistered (FeedKeyRegistered)|0x397ad0e3fa026f61c210e8e110f9afe6523d620f132e3155d33748bfcea99176|\*validator address, \*feedAccount address, pubKey bytes, previousFeedAccount address||
|event|FeedFeedKeyRevoked (FeedKeyRevoked)|0x5aaf7fdb739922e45542b2ff7dfa2a5a2e1a9537a6f30b7bbf2b280b0dfb54a1|\*validator address, \*feedAccount address||
