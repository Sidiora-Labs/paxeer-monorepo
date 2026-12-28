'use client';
import { spendRefusal } from '@/core/wallet-sdk/spend-refusal';
import { useSpendField } from '@/ui/providers/spend-limits';
import { flushSync } from 'react-dom';
import { usePriceInput } from './use-price-input';
import { boundedRead, canReadPrice, onPriceVisibility, priceUnavailable } from './transaction-controls/quote-refresh';
import { useExactPermits } from './permit-preference';
import { onStreamTrade, publishReceipt } from '@/core/market/live-fill';
import { PAXEER_BLOCK_MS } from '@/core/chain-timing';
import { useState,useEffect,useMemo,useRef,useCallback } from 'react';
import { useAccount,usePublicClient,useSwitchChain,useWalletClient } from 'wagmi';
import { erc20Abi, formatUnits,getAddress } from 'viem';
import { useQueryClient } from '@tanstack/react-query';
import { useWalletRuntime } from '@/core/wallet-sdk/runtime';
import { useLiveBalances } from './use-live-balances';
import { browserMarketClient } from '@/core/market/client';
import { readTradePage } from '@/core/market/trade-history';
import { trackEvent } from '@/core/analytics';
import { useCardMinter } from '@/widgets/pnl/use-card-minter';
import { useTransactionAttempt } from '@/hooks/tx/use-transaction-attempt';
import { ChainTradeProvider,tradeFeeAsset,swapRecordWriter,useTradeExecutionDeployment } from './transaction-controls/providers';
import { emitBrowserObservation } from './transaction-controls/measurement';
import { findReceiptPage } from './transaction-controls/history-alignment';
import { TradeJourney,failureReason,type JourneyState } from './transaction-controls/runtime';
import { contextKey,executableQuote,minimumOutput,parseAmount,type TradeContext } from './transaction-controls/domain';
import type { TradeToastData } from './trade-toast';
import { getPaxeerRpcUrl } from '@/core/rpc';
import { orderKey, reserveOrder, usePageOrder } from './transaction-controls/page-order';
import type { SpendReview } from '@/core/wallet-sdk/embedded_sdk/embedded/spend';
import { isWalletRefusal, unclearTrade, type TradeError } from './trade-copy';
import { approveHomeChainTrade, ensureHomeChain, homeChainClient, homeChainMessage, homeChainOfPool, homeBalanceReader, homeTradeFill, marketWalletChain, submitHomeChainTrade } from '../trade/home-chain';
export const LAUNCHPAD_DEFAULT_DECIMALS=6;
export interface UseTradePanelArgs{poolAddress:string; buyPresets?: readonly string[]; snapshotReady?: boolean}
export function currentTradeQuote(state: Pick<JourneyState, 'quote' | 'staleQuote' | 'staleQuoteReason'>, context: TradeContext | undefined, now: number) {
  const quote = context && state.quote && executableQuote(state.quote, context, now) ? state.quote : undefined;
  const previous = state.quote ?? state.staleQuote;
  const sameOrder = context && previous && contextKey(previous.context) === contextKey(context);
  const staleQuoteCause = !quote && sameOrder
    ? state.staleQuoteReason === 'movement' ? 'moved' as const
      : now >= previous.expiresAt ? 'aged' as const : undefined
    : undefined;
  const staleQuote = staleQuoteCause ? previous : undefined;
  const priceMoved = staleQuoteCause === 'moved';
  return { quote, staleQuote, priceMoved, staleQuoteCause };
}
function transactionFailure(error: unknown): TradeError {
  const spend = spendRefusal(error);
  if (spend) return { spend };
  return isWalletRefusal(error) ? failureReason(error) : homeChainMessage(error);
}

export function useTradePanel({poolAddress, buyPresets, snapshotReady = true}:UseTradePanelArgs){
  const {address,isConnected,chainId}=useAccount();const {switchChainAsync}=useSwitchChain();const publicClient=usePublicClient({chainId:125});const {data:walletClient}=useWalletClient();const queryClient=useQueryClient();
  const exactPermits = useExactPermits();
  const [isBuy,setIsBuy]=useState(true),[amount,setAmount]=useState(''),[slippageBps,setSlippage]=useState(100),[transactionError,setTransactionError]=useState<TradeError|null>(null),[toastData,setToastData]=useState<TradeToastData|null>(null);
  const [refresh,setRefresh]=useState(0),[clock,setClock]=useState(Date.now());
  const [journey,setJourney]=useState<TradeJourney|null>(null);
  const [switching,setSwitching]=useState(false),[switchError,setSwitchError]=useState<string|null>(null);
  const [homePending,setHomePending]=useState(false);
  const deployment=useTradeExecutionDeployment();const walletRuntime=useWalletRuntime();const session=walletRuntime.sessions;const sessionVersion=walletRuntime.session?.sessionEpoch;
  // The runtime already binds this session to wagmi's account, connector and chain.
  const walletReady = !!walletRuntime.session && isConnected && !!address;
  const provider=useMemo(()=>publicClient&&deployment?new ChainTradeProvider(publicClient,walletClient,deployment,session):null,[publicClient,walletClient,deployment,session]);
  const pool = /^0x[0-9a-fA-F]{40}$/.test(poolAddress) ? getAddress(poolAddress) : undefined;
  const market = usePriceInput(useMemo(() => publicClient && pool
    ? (signal: AbortSignal) => homeChainOfPool(publicClient.scope({ signal }), pool, getPaxeerRpcUrl())
    : undefined, [publicClient, pool]));
  const [inspectionVersion, renewInspection] = useState(0);
  const inspection = usePriceInput(useMemo(() => provider && pool
    ? (signal: AbortSignal) => provider.inspectPool(pool, signal)
    : undefined, [provider, pool]), inspectionVersion);
  const home = market.value;
  const expires = inspection.value?.inspectionExpires;
  useEffect(() => {
    if (expires === undefined) return;
    const timer = setTimeout(() => renewInspection(v => v + 1), Math.max(0, expires - Date.now()));
    return () => clearTimeout(timer);
  }, [expires]);
  const info = expires !== undefined && Date.now() >= expires ? null : inspection.value;
  const onMarketChain=marketWalletChain(home,chainId);
  const balanceReader=useMemo(()=>home?.registryNumber?homeBalanceReader(home):provider,[home,provider]);
  useEffect(()=>{const timer=setInterval(()=>setClock(Date.now()),500);return()=>clearInterval(timer);},[]);
  useEffect(()=>{setToastData(null);setAmount('');setTransactionError(null);},[address,chainId,poolAddress,sessionVersion]);
  const balances=useLiveBalances({reader:balanceReader,usdl:provider?.deployment.usdl??null,token:info?.token??null,account:address??null,enabled:walletReady&&onMarketChain,scope:`${poolAddress}|${sessionVersion??''}`});
  const refreshBalances=balances.refresh;useEffect(()=>{if(refresh>0)refreshBalances();},[refresh,refreshBalances]);
  const usdlBalance=balances.usdl,tokenBalance=balances.token,balanceTimestamp=balances.observedAt,balanceError=balances.error;
  const {mint:mintPnlCard,reset:resetPnlMint,state:mintState,select:selectPnlFields,publish:publishPnlCard,refresh:refreshPnlCard,revoke:revokePnlCard}=useCardMinter();
  const confirmedRevision=useRef<string|undefined>(undefined);const confirmedSnapshot=useRef<string|undefined>(undefined);
  const handleSharePnl=useCallback(()=>{if(!address||!confirmedRevision.current||!confirmedSnapshot.current){setTransactionError('A confirmed portfolio snapshot revision is required before sharing.');return;}void mintPnlCard({ownerAddress:address,poolAddress,snapshotId:confirmedSnapshot.current});},[address,poolAddress,mintPnlCard]);
  useEffect(()=>{confirmedRevision.current=undefined;if(!provider||!address||!onMarketChain||!walletRuntime.session||typeof window==='undefined'){setJourney(null);return;}let current:TradeJourney;try{current=new TradeJourney(provider,address,window.localStorage,(attempt,receipt,fill)=>{
    // A verified fill owns the order result even if a derived refresh fails.
    if (fill) {
      setAmount('');
      setToastData({type:fill.isBuy?'buy':'sell',inputAmount:formatUnits(fill.inputRaw,fill.isBuy?6:fill.tokenDecimals),inputSymbol:fill.isBuy?'USDL':'Token',outputAmount:formatUnits(fill.outputRaw,fill.isBuy?fill.tokenDecimals:6),outputSymbol:fill.isBuy?'Token':'USDL',newUsdlBalance:null,newTokenBalance:null,tokenName:'Token',txHash:attempt.txHash,feeRaw:fill.feeRaw.toString(),feeAsset:{...fill.feeAsset,symbol:fill.isBuy?'USDL':undefined},receiptHeight:receipt.blockNumber.toString(),historyUpdating:true});
    }
    emitBrowserObservation({kind:'invalidate_batch',txHash:attempt.txHash,receiptHeight:receipt.blockNumber.toString()});
    if(!document.hidden && attempt.action!=='approve')void queryClient.invalidateQueries({predicate:query=>query.queryKey[0]!=='private-account' && /allowance/.test(query.queryHash)}).catch(error=>setTransactionError(`Confirmed transaction; derived refresh unavailable: ${failureReason(error)}`));
    if(attempt.action==='approve'){trackEvent('approval_confirmed',{txHash:attempt.txHash});return;}
    refreshAllowance(v => v + 1);
    if(!fill)return;
    // The journey notifies useSyncExternalStore synchronously. Project both
    // balances at the same priority before React commits the confirmation.
    flushSync(() => publishReceipt(address, attempt.txHash, provider.deployment.usdl, fill));
    trackEvent('trade_confirmed',{txHash:attempt.txHash,action:attempt.action});emitBrowserObservation({kind:'trade_confirmed',txHash:attempt.txHash,receiptHeight:receipt.blockNumber.toString()});
  });}catch(error){setTransactionError(failureReason(error));setJourney(null);return;}setJourney(current);return()=>{current.close();};},[provider,address,onMarketChain,queryClient,sessionVersion,poolAddress]);
  const state=useTransactionAttempt(journey);
  const key = address && chainId && isConnected ? orderKey(address, chainId) : undefined;
  const pending = usePageOrder(key, setTransactionError);
  const currentKey = useRef(key);
  currentKey.current = key;
  useEffect(() => {
    if (pending?.attempt && chainId === 125) journey?.adopt(pending.attempt);
    if (pending?.batch && !pending.waiting && key === orderKey(journey?.account ?? '', 125)) journey?.restoreBatch();
  }, [journey, pending, chainId, key]);
  const [portfolioRevision,setPortfolioRevision]=useState<string>();const [portfolioSnapshot,setPortfolioSnapshot]=useState<string>();
  useEffect(()=>{setPortfolioRevision(undefined);setPortfolioSnapshot(undefined);confirmedRevision.current=undefined;confirmedSnapshot.current=undefined;const identity=walletRuntime.identity;if(!identity||!address||!state.completion)return;const check=()=>{const portfolio=identity.portfolio;const receiptHeight=state.completion?.receipt.blockNumber;const healthy=identity.privateStreamState==='live'&&portfolio?.completeBatch&&portfolio.summary.wallet.toLowerCase()===address.toLowerCase()&&portfolio.summary.watermark.integrity==='healthy'&&(receiptHeight===undefined||BigInt(portfolio.summary.watermark.height)>=receiptHeight);const revision=healthy?portfolio?.summaryRevision:undefined;const snapshot=healthy?portfolio?.snapshotId:undefined;confirmedRevision.current=revision;confirmedSnapshot.current=snapshot;setPortfolioRevision(revision);setPortfolioSnapshot(snapshot);};check();return identity.subscribe(check);},[walletRuntime.identity,address,state.completion,sessionVersion]);
  useEffect(()=>{if(!toastData||!info)return;setToastData(previous=>previous?{...previous,balanceObservedAt:balanceTimestamp,newUsdlBalance:usdlBalance===null?null:formatUnits(usdlBalance,6),newTokenBalance:tokenBalance===null?null:formatUnits(tokenBalance,info.decimals)}:null);},[usdlBalance,tokenBalance,info,balanceTimestamp]);
  useEffect(() => {
    const completed = state.completion;
    if (!completed) return;
    const { attempt, receipt, fill } = completed;
    const controller = new AbortController();
    let settled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const aligned = () => {
      settled = true;
      controller.abort();
      clearTimeout(retry);
      setToastData(previous => previous?.txHash === attempt.txHash
        ? { ...previous, historyUpdating: false } : previous);
    };
    const unsubscribe = onStreamTrade(row => {
      if (row.position.transactionHash.toLowerCase() === attempt.txHash.toLowerCase() &&
          row.poolAddress.toLowerCase() === fill.pool.toLowerCase()) aligned();
    });
    const refreshHistory = async () => {
      if (document.hidden) return;
      document.removeEventListener('visibilitychange', refreshHistory);
      if (controller.signal.aborted || settled) return;
      // Allow two blocks for a stream event after the first visible read.
      // A stalled or stale page gets at most one more request.
      retry ??= setTimeout(readWhenVisible, 2 * PAXEER_BLOCK_MS);
      try {
        const history = await findReceiptPage(receipt.blockNumber, attempt.txHash,
          cursor => readTradePage(browserMarketClient(), fill.pool, cursor, controller.signal));
        if (!history || settled || controller.signal.aborted) return;
        emitBrowserObservation({ kind: 'history_aligned', txHash: attempt.txHash,
          receiptHeight: receipt.blockNumber.toString(), watermarkHeight: history.watermark!.height,
          integrity: history.watermark!.integrity, requestId: history.requestId });
        aligned();
      } catch {
        // The stream can still align a delayed or unavailable history page.
      }
    };
    const readWhenVisible = () => {
      if (document.hidden) document.addEventListener('visibilitychange', refreshHistory);
      else void refreshHistory();
    };
    const timer = setTimeout(readWhenVisible, 0);
    return () => {
      clearTimeout(timer);
      clearTimeout(retry);
      document.removeEventListener('visibilitychange', refreshHistory);
      controller.abort();
      unsubscribe();
    };
  }, [state.completion]);
  const inputDecimals = isBuy ? info?.usdlDecimals : info?.decimals;
  const activeBalance = isBuy ? usdlBalance : tokenBalance;
  const amountInput = parseAmount(amount, inputDecimals, activeBalance ?? undefined);
  const parsedAmount = amountInput.parsedRaw;
  const hasAmount = parsedAmount !== undefined && parsedAmount > 0n;
  const funded = hasAmount && activeBalance !== null && parsedAmount <= activeBalance;
  const route = useMemo(() => snapshotReady && address && onMarketChain && info && deployment ? {
    chainId: 125, manifestRevision: deployment.revision, pool: poolAddress,
    token: isBuy ? deployment.usdl : info.token, router: deployment.router,
    sender: address, recipient: address, isBuy, opticalRevision: info.opticalRevision, opticalData: '0x',
  } as const : undefined, [snapshotReady, address, onMarketChain, info, deployment, isBuy, poolAddress]);
  const context = useMemo<TradeContext | undefined>(() =>
    route && hasAmount && parsedAmount !== undefined ? { ...route, inputRaw: parsedAmount } : undefined,
  [route, hasAmount, parsedAmount]);
  const presets = buyPresets?.join(',');
  const lastActivity = useRef(0);
  const startReview = useRef<() => void>(() => {});
  const activity = () => {
    lastActivity.current = Date.now();
    if (hasAmount) startReview.current();
  };
  const panelEvents = {
    onPointerMoveCapture: activity, onPointerDownCapture: activity,
    onTouchStartCapture: activity, onTouchMoveCapture: activity,
    onFocusCapture: activity, onKeyDownCapture: activity, onInputCapture: activity,
  };
  const warmIntent = () => {
    activity();
    if (home?.registryNumber === 0) journey?.warmIntent();
  };
  const reviewHead = balances.reviewHead;
  useEffect(() => {
    if (!journey || home?.registryNumber !== 0) return;
    journey.reviewHead = reviewHead;
    return () => { journey.reviewHead = undefined; };
  }, [journey, home, reviewHead]);
  useEffect(() => {
    if (!journey || !context || home?.registryNumber !== 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = (tick = false) => {
      timer = undefined;
      if (Date.now() - lastActivity.current >= 20000 || !canReadPrice() || journey.pending) return;
      journey.warmIntent(tick);
      timer = setTimeout(() => poll(true), PAXEER_BLOCK_MS);
    };
    const start = () => { if (timer === undefined) poll(); };
    startReview.current = start;
    start();
    const stop = onPriceVisibility(start);
    return () => {
      clearTimeout(timer);
      startReview.current = () => {};
      stop();
    };
  }, [journey, context, home]);
  // A single initial preset sample keeps instant buy available. No timer,
  // fill subscription or visibility poll runs for an empty panel.
  useEffect(() => {
    if (!journey || !route?.isBuy || !presets || home?.registryNumber !== 0 ||
        journey.pending || !canReadPrice()) return;
    const contexts = [...new Set(presets.split(','))].slice(0, 4).flatMap(amount => {
      const inputRaw = parseAmount(amount, 6).parsedRaw;
      return inputRaw && inputRaw > 0n ? [{ ...route, inputRaw }] : [];
    });
    const controller = new AbortController();
    const { signal } = controller;
    const head = boundedRead(signal, scope => reviewHead(scope) ??
      journey.provider.publicClient.scope({ signal: scope }).getBlockNumber({ cacheTime: 0 }));
    journey.provider.warmPresets(contexts, signal, head);
    void head.then(height => {
      if (!signal.aborted && canReadPrice() && !journey.pending)
        journey.provider.prepareSlots(height, signal, Date.now());
    }, () => {});
    const stop = onPriceVisibility(() => { if (!canReadPrice()) controller.abort(); });
    return () => { controller.abort(); stop(); };
  }, [journey, route, presets, home, reviewHead]);
  useEffect(() => { journey?.setContext(context, home?.registryNumber === 0 ? slippageBps : undefined); }, [journey, context, home, slippageBps]);
  // Allowance is a hint for preparing the button. It depends on the asset
  // and wallet, never the amount. Execution checks it again at the press.
  const inputToken = isBuy ? deployment?.usdl : info?.token;
  const callerPayment = deployment?.callerPayment === true && home?.registryNumber === 0;
  const [allowanceRevision, refreshAllowance] = useState(0);
  const allowanceRead = usePriceInput(useMemo(() => {
    if (callerPayment || !provider || !deployment || !address || !inputToken || !home || !onMarketChain || !walletReady) return;
    const client = home.registryNumber === 0 ? provider.publicClient : homeChainClient(home);
    return (signal: AbortSignal) => client.scope({ signal }).readContract({
      address: inputToken, abi: erc20Abi, functionName: 'allowance',
      args: [address, deployment.spender],
    });
  }, [callerPayment, provider, deployment, address, inputToken, home, onMarketChain, walletReady]), refresh + allowanceRevision);
  const allowance = allowanceRead.value;
  // The last timer tick can predate a just-arrived quote by up to 500 ms.
  const quoteNow = Date.now();
  const {quote,staleQuote,priceMoved,staleQuoteCause}=currentTradeQuote(state,context,quoteNow);
  const needsApproval=!callerPayment&&hasAmount&&(allowance!==null&&parsedAmount!==undefined&&allowance<parsedAmount);const unresolved=!!state.batch||state.attempts.some(attempt=>!attempt.receipt&&!['cancelled','replaced','changed_action'].includes(attempt.state));const isPending=state.signing||unresolved||homePending||!!pending;
  // The sender simulation checks spendable balance with the quote.
  const local = home?.registryNumber === 0;
  const balancesFresh = balanceTimestamp !== undefined && !balanceError &&
    clock - balanceTimestamp <= (local ? 15000 : 10000);
  useEffect(() => {
    if (!hasAmount || isPending || local) return;
    const timer = setInterval(() => {
      if (canReadPrice() && !journey?.pending) refreshBalances();
    }, 9000);
    return () => clearInterval(timer);
  }, [hasAmount, isPending, local, journey, refreshBalances]);
  const lastRead = useRef(balanceTimestamp);
  lastRead.current = balanceTimestamp;
  useEffect(() => {
    if (amount && !journey?.pending && canReadPrice() &&
        lastRead.current !== undefined && Date.now() - lastRead.current > 9000) refreshBalances();
  }, [amount, isBuy, journey, refreshBalances]);
  const [prepared,setPrepared]=useState<Awaited<ReturnType<TradeJourney['prepareOrder']>>>();
  useEffect(()=>{
    setPrepared(undefined);
    if(!funded||!journey||!quote||(!callerPayment&&allowance===null)||home?.registryNumber!==0||document.hidden)return;
    const controller=new AbortController();
    void boundedRead(controller.signal, signal =>
      journey.prepareOrder(quote,slippageBps,allowance ?? 0n,signal,exactPermits)
    ).then(order=>{
      if(!controller.signal.aborted)setPrepared(order);
    }).catch(error=>{if(!controller.signal.aborted)setTransactionError(failureReason(error));});
    return ()=>controller.abort();
  },[funded,journey,quote,allowance,callerPayment,home,slippageBps,exactPermits]);
  const homeOrder = useRef(context);
  homeOrder.current = context;
  const failedInput = [market, inspection, allowanceRead].find(input => input.failed);
  const priceError = failedInput || state.quoteStatus === 'unavailable' ? priceUnavailable : undefined;
  const preparing=!priceError&&funded&&!transactionError&&!!quote&&((!callerPayment&&allowance===null)||(home?.registryNumber===0&&(prepared?.quote!==quote||prepared.bps!==slippageBps)));
  const [press, setPress] = useState<{ quote: NonNullable<typeof quote>; bps: number; review?: SpendReview }>();
  const handleTrade=useCallback(async(review?: SpendReview)=>{
    setTransactionError(null);
    if (!snapshotReady || !journey || !context || !quote || isPending) return;
    if (local && (!prepared || prepared.quote !== quote || prepared.bps !== slippageBps)) {
      setPress({ quote, bps: slippageBps, review });
      return;
    }
    if (!funded || (!local && (!balancesFresh || preparing))) return;
    if (!key || review?.signal.aborted) return;
    const finish = reserveOrder(key);
    if (!finish) return;
    try{
      const scope=session.capture();
      if(home?.registryNumber){
        if(!walletClient||!address)throw new Error('Connect wallet to trade.');
        journey.setHomePending(true);setHomePending(true);
        try{
          if(needsApproval)await approveHomeChainTrade(walletClient,home,address,getAddress(context.token),deployment!.spender,(1n<<256n)-1n);
          session.assertCurrent(scope,true);
          if(homeOrder.current!==context||!executableQuote(quote,context,Date.now()))throw new Error("Order changed.");
          const minimum=minimumOutput(quote.outputRaw,slippageBps);const receipt=await submitHomeChainTrade(walletClient,home,address,getAddress(context.router),deployment!.spender,getAddress(context.pool),getAddress(context.token),context.inputRaw,minimum,BigInt(Math.floor(Date.now()/1000)+360),quote.expiresAt,context.isBuy);const fill=homeTradeFill(receipt,{emitter:swapRecordWriter(deployment!),pool:getAddress(context.pool),account:address,isBuy:context.isBuy,amount:context.inputRaw,minimum});setRefresh(v=>v+1);setAmount('');setToastData({type:isBuy?'buy':'sell',inputAmount:formatUnits(context.inputRaw,isBuy?6:info?.decimals??0),inputSymbol:isBuy?'USDL':'Token',outputAmount:formatUnits(fill.amountOut,isBuy?info?.decimals??0:6),outputSymbol:isBuy?'Token':'USDL',newUsdlBalance:null,newTokenBalance:null,tokenName:'Token',txHash:receipt.transactionHash,feeRaw:fill.fee.toString(),feeAsset:{...tradeFeeAsset(context.isBuy,deployment!.usdl,getAddress(info!.token),info!.decimals),symbol:context.isBuy?'USDL':undefined},receiptHeight:receipt.blockNumber.toString(),historyUpdating:true});
        }finally{journey.setHomePending(false);setHomePending(false);}
      }else{
        if(!prepared||prepared.quote!==quote||prepared.bps!==slippageBps)return;
        await prepared.submit(scope, review);
      }
      trackEvent('trade_submitted',{side:isBuy?'buy':'sell'});
    }catch(error){
      if (currentKey.current === key) setTransactionError(transactionFailure(error));
      finish(error);
    }finally{
      finish();
      if (needsApproval && !journey.pending) refreshAllowance(v => v + 1);
      if(needsApproval&&!prepared?.atomic)journey.requote();
    }
  },[key,snapshotReady,local,journey,context,quote,funded,balancesFresh,isPending,preparing,session,home,walletClient,address,needsApproval,deployment,slippageBps,isBuy,info,prepared]);
  useEffect(() => {
    if (!press) return;
    if (press.quote !== quote || press.bps !== slippageBps || transactionError || priceError || isPending) {
      setPress(undefined);
    } else if (prepared?.quote === quote && prepared?.bps === slippageBps && funded) {
      setPress(undefined);
      void handleTrade(press.review);
    }
  }, [press, quote, slippageBps, transactionError, priceError, isPending, prepared, funded, handleTrade]);
  // Reuse a completed, account-bound instant quote in the click task.
  // Cold presets and approvals follow the normal review flow.
  const withPresetField = useSpendField(setAmount);
  const tryInstantBuy = (value: string) => {
    const inputRaw = parseAmount(value, 6).parsedRaw;
    if (!snapshotReady || !journey || !route?.isBuy || !inputRaw || inputRaw <= 0n || !walletReady ||
        home?.registryNumber !== 0 || !balancesFresh || isPending || activeBalance === null ||
        inputRaw > activeBalance || (!callerPayment && (allowance === null || allowance < inputRaw))) return false;
    const preset = journey.selectPreset({ ...route, inputRaw });
    if (!preset) return false;
    setTransactionError(null);
    if (!key) return false;
    const finish = reserveOrder(key);
    if (!finish) return false;
    void withPresetField(async () => {
      try {
        const scope = session.capture();
        const order = await journey.prepareOrder(preset, slippageBps, allowance ?? 0n, scope.signal);
        await order.submit(scope);
        trackEvent('trade_submitted', { side: 'buy' });
      } catch (error) {
        if (currentKey.current === key) setTransactionError(transactionFailure(error));
        finish(error);
      } finally { finish(); }
    });
    return true;
  };
  const setSlippageBps=useCallback((bps:number)=>{if(!Number.isInteger(bps)||bps<1||bps>5000)return;setSlippage(bps);try{localStorage.setItem('sidiora:slippage:125',String(bps));}catch{}},[]);
  useEffect(()=>{try{const saved=localStorage.getItem('sidiora:slippage:125');if(saved&&/^\d+$/.test(saved)){const value=Number(saved);if(Number.isInteger(value)&&value>=1&&value<=5000)setSlippage(value);}}catch{}},[]);
  const switchToPaxeer=useCallback(async()=>{if(switching)return;setSwitching(true);setSwitchError(null);try{if(home?.registryNumber){if(!walletClient)throw new Error('Connect wallet to trade.');await ensureHomeChain(walletClient,home);}else await switchChainAsync({chainId:125});}catch(error){setSwitchError(homeChainMessage(error));}finally{setSwitching(false);}},[switchChainAsync,switching,home,walletClient]);
  useEffect(()=>{setSwitchError(null);},[chainId]);
  const handleSellPct=(pct:number)=>{if(tokenBalance!==null&&info&&Number.isInteger(pct)&&pct>=0&&pct<=100)setAmount(formatUnits(tokenBalance*BigInt(pct)/100n,info.decimals));};
  const handleMax=()=>{if(activeBalance!==null&&inputDecimals!==undefined)setAmount(formatUnits(activeBalance,inputDecimals));};
  const estOutput=quote&&info?formatUnits(quote.outputRaw,isBuy?info.decimals:6):null;let minOut:string|undefined;try{if(quote)minOut=minimumOutput(quote.outputRaw,slippageBps).toString();}catch{}
  return {tryInstantBuy,warmIntent,panelEvents,poolInspectionPending:!snapshotReady || (!!provider&&!info&&!transactionError&&!priceError),balanceTimestamp,balanceError,balancesFresh:balancesFresh||!!(local&&quote),staleQuote,priceMoved,staleQuoteCause,quoteRequesting:!(local&&quote)&&!priceError&&(preparing||state.quoteStatus==='requesting'),retryQuote:()=>{
    setTransactionError(null);
    if (failedInput) failedInput.retry();
    else journey?.requote();
  },refreshBalances:balances.refresh,deployment,isBuy,amount,setAmount,switchMode:(buy:boolean)=>{setIsBuy(buy);setAmount('');},tokenName:'Token',tokenAddress:info?.token??null,slippageBps,setSlippageBps,atomic:prepared?.atomic,sequential:prepared?.sequential,address,isConnected:isConnected&&onMarketChain&&!!deployment,walletConnected:isConnected,signedIn:walletReady,permit:prepared?.permit,permitReady:prepared?.permitReady,exactPermits,prompt:state.prompt,wrongNetwork:isConnected&&!!home&&!onMarketChain,deploymentUnavailable:!deployment||!home,switchToPaxeer,switching,switchError,usdlBalance,tokenBalance,usdlBalFmt:usdlBalance===null?null:formatUnits(usdlBalance,6),tokenBalFmt:tokenBalance===null||!info?null:formatUnits(tokenBalance,info.decimals),usdlDecimals:6,tokenDecimals:info?.decimals??0,inputDecimals:inputDecimals??0,hasAmount,parsedAmount,amountError:amountInput.errorCode,quote,estOutput,feeAmt:quote?.feeComponents.map(String).join(', ')??null,priceImpact:quote?quote.impactBps/100:null,feePercent:null,poolStats:null,needsApproval,approveConfirming:(state.prompt==='approval'||homePending)&&needsApproval&&!prepared?.sequential,approvalError:(pending?.lost && unclearTrade)||state.integrityError||state.storageError||(!deployment?'Attested trading deployment unavailable':undefined)||priceError||transactionError||state.quoteError,insufficientBalance:amountInput.errorCode==='insufficient_balance',quoteUnavailable:hasAmount&&(!quote||!minOut||(!local&&(preparing||activeBalance===null||!balancesFresh))),isPending,buyPending:isPending&&isBuy,sellPending:isPending&&!isBuy,handleTrade,handleSellPct,handleMax,handleSharePnl,toastData,setToastData,mintState,resetPnlMint,selectPnlFields,publishPnlCard,refreshPnlCard,revokePnlCard,pnlSnapshotId:portfolioSnapshot,canShare:!!portfolioRevision&&!!portfolioSnapshot,journey,journeyState:state,minOut,restrictions:info?.restrictions??['Trading limits unknown'],quoteAge:quote?Math.floor((quoteNow-quote.quotedAt)/1000):null};
}
