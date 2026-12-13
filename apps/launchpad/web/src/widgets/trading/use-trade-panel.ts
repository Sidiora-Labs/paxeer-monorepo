'use client';
import { useExactPermits } from './permit-preference';
import { onReceipt, onStreamTrade, publishReceipt } from '@/core/market/live-fill';
import { PAXEER_BLOCK_MS } from '@/core/chain-timing';
import { useState,useEffect,useMemo,useRef,useCallback } from 'react';
import { useAccount,usePublicClient,useSwitchChain,useWalletClient } from 'wagmi';
import { erc20Abi, formatUnits,getAddress } from 'viem';
import { useQueryClient } from '@tanstack/react-query';
import { useWalletRuntime } from '@/core/wallet-sdk/runtime';
import { useLiveBalances } from './use-live-balances';
import { decodeV2Contract } from '@kindle/sdk';
import { dataApiUrl } from '@/core/sdk-config';
import { trackEvent } from '@/core/analytics';
import { useCardMinter } from '@/widgets/pnl/use-card-minter';
import { useTransactionAttempt } from '@/hooks/tx/use-transaction-attempt';
import { ChainTradeProvider,tradeFeeAsset,swapRecordWriter,useTradeExecutionDeployment } from './transaction-controls/providers';
import { emitBrowserObservation } from './transaction-controls/measurement';
import { tradeHistoryAligned } from './transaction-controls/history-alignment';
import { TradeJourney,failureReason,type JourneyState } from './transaction-controls/runtime';
import { contextKey,executableQuote,minimumOutput,parseAmount,type TradeContext } from './transaction-controls/domain';
import type { TradeToastData } from './trade-toast';
import { getPaxeerRpcUrl } from '@/core/rpc';
import { isWalletRefusal } from './trade-copy';
import { approveHomeChainTrade, ensureHomeChain, homeChainClient, homeChainMessage, homeChainOfPool, homeBalanceReader, homeTradeFill, marketWalletChain, submitHomeChainTrade, type HomeChain } from '../trade/home-chain';
export const LAUNCHPAD_DEFAULT_DECIMALS=6;
export interface UseTradePanelArgs{poolAddress:string; buyPresets?: readonly string[]}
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
export function useTradePanel({poolAddress, buyPresets}:UseTradePanelArgs){
  const {address,isConnected,chainId}=useAccount();const {switchChainAsync}=useSwitchChain();const publicClient=usePublicClient({chainId:125});const {data:walletClient}=useWalletClient();const queryClient=useQueryClient();
  const exactPermits = useExactPermits();
  const [isBuy,setIsBuy]=useState(true),[amount,setAmount]=useState(''),[slippageBps,setSlippage]=useState(100),[transactionError,setTransactionError]=useState<string|null>(null),[toastData,setToastData]=useState<TradeToastData|null>(null);
  const [info,setInfo]=useState<Awaited<ReturnType<ChainTradeProvider['inspectPool']>>|null>(null),[allowance,setAllowance]=useState<bigint|null>(null),[refresh,setRefresh]=useState(0),[clock,setClock]=useState(Date.now());
  const [journey,setJourney]=useState<TradeJourney|null>(null);
  const [switching,setSwitching]=useState(false),[switchError,setSwitchError]=useState<string|null>(null);
  const [home,setHome]=useState<HomeChain|null>(null),[homePending,setHomePending]=useState(false);
  const deployment=useTradeExecutionDeployment();const walletRuntime=useWalletRuntime();const session=walletRuntime.sessions;const sessionVersion=walletRuntime.session?.sessionEpoch;
  // The runtime already binds this session to wagmi's account, connector and chain.
  const walletReady = !!walletRuntime.session && isConnected && !!address;
  const provider=useMemo(()=>publicClient&&deployment?new ChainTradeProvider(publicClient,walletClient,deployment,session):null,[publicClient,walletClient,deployment,session]);
  useEffect(()=>{if(!publicClient||!/^0x[0-9a-fA-F]{40}$/.test(poolAddress)){setHome(null);return;}let active=true;setHome(null);void homeChainOfPool(publicClient,getAddress(poolAddress),getPaxeerRpcUrl(),'https://paxscan.paxeer.app').then(value=>{if(active)setHome(value);}).catch(error=>{if(active)setTransactionError(homeChainMessage(error));});return()=>{active=false;};},[publicClient,poolAddress,refresh]);
  const onMarketChain=marketWalletChain(home,chainId);
  const balanceReader=useMemo(()=>home?.registryNumber?homeBalanceReader(home):provider,[home,provider]);
  useEffect(()=>{const timer=setInterval(()=>setClock(Date.now()),500);return()=>clearInterval(timer);},[]);
  useEffect(()=>{setInfo(null);},[provider,poolAddress]);
  useEffect(()=>{const controller=new AbortController();if(!provider||!/^0x[0-9a-fA-F]{40}$/.test(poolAddress))return;void provider.inspectPool(getAddress(poolAddress),controller.signal).then(value=>{if(!controller.signal.aborted)setInfo(value);}).catch(error=>{if(!controller.signal.aborted)setTransactionError(failureReason(error));});return()=>controller.abort();},[provider,poolAddress,refresh]);
  useEffect(()=>{setToastData(null);setAmount('');setTransactionError(null);setAllowance(null);},[address,poolAddress,sessionVersion]);
  const balances=useLiveBalances({reader:balanceReader,usdl:provider?.deployment.usdl??null,token:info?.token??null,account:address??null,enabled:walletReady&&onMarketChain,scope:`${poolAddress}|${sessionVersion??''}`});
  const refreshBalances=balances.refresh;useEffect(()=>{if(refresh>0)refreshBalances();},[refresh,refreshBalances]);
  const usdlBalance=balances.usdl,tokenBalance=balances.token,balanceTimestamp=balances.observedAt,balanceError=balances.error;
  const {mint:mintPnlCard,reset:resetPnlMint,state:mintState,select:selectPnlFields,publish:publishPnlCard,refresh:refreshPnlCard,revoke:revokePnlCard}=useCardMinter();
  const confirmedRevision=useRef<string|undefined>(undefined);const confirmedSnapshot=useRef<string|undefined>(undefined);
  const handleSharePnl=useCallback(()=>{if(!address||!confirmedRevision.current||!confirmedSnapshot.current){setTransactionError('A confirmed portfolio snapshot revision is required before sharing.');return;}void mintPnlCard({ownerAddress:address,poolAddress,snapshotId:confirmedSnapshot.current});},[address,poolAddress,mintPnlCard]);
  useEffect(()=>{confirmedRevision.current=undefined;if(!provider||!address||!onMarketChain||!walletRuntime.session||typeof window==='undefined'){setJourney(null);return;}let current:TradeJourney;try{current=new TradeJourney(provider,address,window.localStorage,(attempt,receipt,fill)=>{
    emitBrowserObservation({kind:'invalidate_batch',txHash:attempt.txHash,receiptHeight:receipt.blockNumber.toString()});
    if(!document.hidden && attempt.action!=='approve')void queryClient.invalidateQueries({predicate:query=>query.queryKey[0]!=='private-account' && /trades|allowance/.test(JSON.stringify(query.queryKey))}).catch(error=>setTransactionError(`Confirmed transaction; derived refresh unavailable: ${failureReason(error)}`));
    if(attempt.action==='approve'){trackEvent('approval_confirmed',{txHash:attempt.txHash});return;}
    refreshAllowance(v => v + 1);
    if(!fill)return;
    publishReceipt(address,attempt.txHash,provider.deployment.usdl,fill);
    trackEvent('trade_confirmed',{txHash:attempt.txHash,action:attempt.action});emitBrowserObservation({kind:'trade_confirmed',txHash:attempt.txHash,receiptHeight:receipt.blockNumber.toString()});
    setToastData({type:fill.isBuy?'buy':'sell',inputAmount:formatUnits(fill.inputRaw,fill.isBuy?6:fill.tokenDecimals),inputSymbol:fill.isBuy?'USDL':'Token',outputAmount:formatUnits(fill.outputRaw,fill.isBuy?fill.tokenDecimals:6),outputSymbol:fill.isBuy?'Token':'USDL',newUsdlBalance:null,newTokenBalance:null,tokenName:'Token',txHash:attempt.txHash,feeRaw:fill.feeRaw.toString(),feeAsset:{...fill.feeAsset,symbol:fill.isBuy?'USDL':undefined},receiptHeight:receipt.blockNumber.toString(),historyUpdating:true});setAmount('');
  });}catch(error){setTransactionError(failureReason(error));setJourney(null);return;}setJourney(current);return()=>{current.close();};},[provider,address,onMarketChain,queryClient,sessionVersion]);
  const state=useTransactionAttempt(journey);
  const [portfolioRevision,setPortfolioRevision]=useState<string>();const [portfolioSnapshot,setPortfolioSnapshot]=useState<string>();
  useEffect(()=>{setPortfolioRevision(undefined);setPortfolioSnapshot(undefined);confirmedRevision.current=undefined;confirmedSnapshot.current=undefined;const identity=walletRuntime.identity;if(!identity||!address||!state.completion)return;const check=()=>{const portfolio=identity.portfolio;const receiptHeight=state.completion?.receipt.blockNumber;const healthy=identity.privateStreamState==='live'&&portfolio?.completeBatch&&portfolio.summary.wallet.toLowerCase()===address.toLowerCase()&&portfolio.summary.watermark.integrity==='healthy'&&(receiptHeight===undefined||BigInt(portfolio.summary.watermark.height)>=receiptHeight);const revision=healthy?portfolio?.summaryRevision:undefined;const snapshot=healthy?portfolio?.snapshotId:undefined;confirmedRevision.current=revision;confirmedSnapshot.current=snapshot;setPortfolioRevision(revision);setPortfolioSnapshot(snapshot);};check();return identity.subscribe(check);},[walletRuntime.identity,address,state.completion,sessionVersion]);
  useEffect(()=>{if(!toastData||!info)return;setToastData(previous=>previous?{...previous,balanceObservedAt:balanceTimestamp,newUsdlBalance:usdlBalance===null?null:formatUnits(usdlBalance,6),newTokenBalance:tokenBalance===null?null:formatUnits(tokenBalance,info.decimals)}:null);},[usdlBalance,tokenBalance,info,balanceTimestamp]);
  useEffect(()=>{const completed=state.completion;if(!completed)return;const controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;let reads=0;const refreshHistory=async()=>{if(document.hidden||reads>=4)return;reads++;try{const response=await fetch(dataApiUrl(`/v2/pools/${completed.fill.pool}/trades?limit=100`),{signal:controller.signal});if(!response.ok)throw new Error('History temporarily unavailable');const history=decodeV2Contract('TradesResponse',await response.json());const aligned=tradeHistoryAligned(history,completed.receipt.blockNumber,completed.attempt.txHash);if(aligned){reads=4;emitBrowserObservation({kind:'history_aligned',txHash:completed.attempt.txHash,receiptHeight:completed.receipt.blockNumber.toString(),watermarkHeight:history.watermark!.height,integrity:history.watermark!.integrity,requestId:response.headers.get('x-request-id')??undefined});setToastData(previous=>previous?.txHash===completed.attempt.txHash?{...previous,historyUpdating:false}:previous);return;}}catch{if(controller.signal.aborted)return;}if(reads<4)timer=setTimeout(()=>void refreshHistory(),PAXEER_BLOCK_MS);};const resume=()=>{clearTimeout(timer);if(!document.hidden)void refreshHistory();};document.addEventListener('visibilitychange',resume);void refreshHistory();return()=>{document.removeEventListener('visibilitychange',resume);controller.abort();clearTimeout(timer);};},[state.completion]);
  const inputDecimals = isBuy ? info?.usdlDecimals : info?.decimals;
  const activeBalance = isBuy ? usdlBalance : tokenBalance;
  const amountInput = parseAmount(amount, inputDecimals, activeBalance ?? undefined);
  const parsedAmount = amountInput.parsedRaw;
  const hasAmount = parsedAmount !== undefined && parsedAmount > 0n;
  const funded = hasAmount && activeBalance !== null && parsedAmount <= activeBalance;
  const route = useMemo(() => address && onMarketChain && info && deployment ? {
    chainId: 125, manifestRevision: deployment.revision, pool: poolAddress,
    token: isBuy ? deployment.usdl : info.token, router: deployment.router,
    sender: address, recipient: address, isBuy, opticalRevision: info.opticalRevision, opticalData: '0x',
  } as const : undefined, [address, onMarketChain, info, deployment, isBuy, poolAddress]);
  const context = useMemo<TradeContext | undefined>(() =>
    route && hasAmount && parsedAmount !== undefined ? { ...route, inputRaw: parsedAmount } : undefined,
  [route, hasAmount, parsedAmount]);
  const presets = buyPresets?.join(',');
  const outstanding = state.attempts.some(update => !update.receipt &&
    !['replaced', 'cancelled', 'changed_action'].includes(update.state));
  const warmOrder = (hasAmount || !!presets) && !outstanding && !state.batch;
  useEffect(() => {
    if (!journey || !route || home?.registryNumber !== 0 || !warmOrder) return;
    const contexts = route.isBuy && presets ? [...new Set(presets.split(','))].slice(0, 4).flatMap(amount => {
      const inputRaw = parseAmount(amount, 6).parsedRaw;
      return inputRaw && inputRaw > 0n ? [{ ...route, inputRaw }] : [];
    }) : [];
    const controller = new AbortController();
    const { signal } = controller;
    const client = journey.provider.publicClient.scope({ signal });
    let reading = false;
    let lastHeight: bigint | undefined;
    let warmedAt = 0;
    const refresh = async () => {
      if (reading || document.hidden || journey.state.signing) return;
      reading = true;
      try {
        const head = client.getBlockNumber({ cacheTime: 0 });
        // Start the first preset reads alongside the head and balances.
        const initial = contexts.length > 0 && warmedAt === 0;
        if (initial) journey.provider.warmPresets(contexts, signal, head);
        const height = await head;
        if (signal.aborted || document.hidden) return;
        // A head crossing the click must not enqueue another four RPCs.
        if (journey.state.signing) return;
        const now = Date.now();
        journey.provider.prepareSlots(height, signal, now);
        if (contexts.length && (lastHeight !== height || now - warmedAt >= 25000)) {
          if (!initial) journey.provider.warmPresets(contexts, signal, height);
          lastHeight = height;
          warmedAt = now;
        }
      } catch {
        // A missed update leaves the normal quote and latest inspection available.
      } finally {
        reading = false;
      }
    };
    const changed = (pool: string) => {
      if (pool.toLowerCase() !== route.pool.toLowerCase()) return;
      lastHeight = undefined;
      void refresh();
    };
    const stopStream = onStreamTrade(row => changed(row.poolAddress));
    const stopReceipt = onReceipt(({ row }) => changed(row.poolAddress));
    document.addEventListener('visibilitychange', refresh);
    const timer = setInterval(refresh, PAXEER_BLOCK_MS);
    void refresh();
    return () => {
      clearInterval(timer);
      controller.abort();
      stopStream();
      stopReceipt();
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [journey, route, presets, home, warmOrder]);
  useEffect(() => { journey?.setContext(context); }, [journey, context]);
  // Allowance is a hint for preparing the button. It depends on the asset
  // and wallet, never the amount. Execution checks it again at the press.
  const inputToken = isBuy ? deployment?.usdl : info?.token;
  const callerPayment = deployment?.callerPayment === true && home?.registryNumber === 0;
  const [allowanceRevision, refreshAllowance] = useState(0);
  useEffect(() => {
    setAllowance(null);
    if (callerPayment || !provider || !deployment || !address || !inputToken || !home || !onMarketChain || !walletReady) return;
    const client = home.registryNumber === 0 ? provider.publicClient : homeChainClient(home);
    let active = true;
    void client.readContract({
      address: inputToken, abi: erc20Abi, functionName: 'allowance',
      args: [address, deployment.spender],
    }).then(value => {
      if (active) setAllowance(value);
    }).catch(error => {
      if (active) setTransactionError(homeChainMessage(error));
    });
    return () => { active = false; };
  }, [callerPayment, provider, deployment, address, inputToken, home, onMarketChain, walletReady, refresh, allowanceRevision]);
  useEffect(()=>{const last=state.attempts.filter(update=>update.attempt.action==='approve').sort((a,b)=>b.attempt.submittedAt-a.attempt.submittedAt)[0];if(last?.state==='confirmed_reverted')setAllowance(null);},[state.attempts]);
  // The last timer tick can predate a just-arrived quote by up to 500 ms.
  const quoteNow = Date.now();
  const {quote,staleQuote,priceMoved,staleQuoteCause}=currentTradeQuote(state,context,quoteNow);
  const needsApproval=!callerPayment&&hasAmount&&(allowance!==null&&parsedAmount!==undefined&&allowance<parsedAmount);const unresolved=!!state.batch||state.attempts.some(attempt=>!attempt.receipt&&!['cancelled','replaced','changed_action'].includes(attempt.state));const isPending=state.signing||unresolved||homePending;
  const balancesFresh=balanceTimestamp!==undefined&&!balanceError&&clock-balanceTimestamp<=10000;
  // Refresh on intent, including an amount that exceeds a previously read balance.
  const lastRead = useRef(balanceTimestamp);
  lastRead.current = balanceTimestamp;
  useEffect(() => {
    if (amount && lastRead.current !== undefined && Date.now() - lastRead.current > 9000) refreshBalances();
  }, [amount, isBuy, refreshBalances]);
  const [prepared,setPrepared]=useState<Awaited<ReturnType<TradeJourney['prepareOrder']>>>();
  useEffect(()=>{
    setPrepared(undefined);
    if(!funded||!journey||!quote||(!callerPayment&&allowance===null)||home?.registryNumber!==0||document.hidden)return;
    const controller=new AbortController();
    void journey.prepareOrder(quote,slippageBps,allowance ?? 0n,controller.signal,exactPermits).then(order=>{
      if(!controller.signal.aborted)setPrepared(order);
    }).catch(error=>{if(!controller.signal.aborted)setTransactionError(failureReason(error));});
    return ()=>controller.abort();
  },[funded,journey,quote,allowance,callerPayment,home,slippageBps,exactPermits]);
  useEffect(()=>{
    if(!journey||!context||isPending)return;
    const wake = () => { if (!document.hidden && !journey.state.signing) journey.requote(); };
    window.addEventListener('focus', wake);
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
    return () => {
      window.removeEventListener('focus', wake);
      window.removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', wake);
    };
  },[journey,context,isPending]);
  const homeOrder = useRef(context);
  homeOrder.current = context;
  const preparing=funded&&!transactionError&&!!quote&&((!callerPayment&&allowance===null)||(home?.registryNumber===0&&(prepared?.quote!==quote||prepared.bps!==slippageBps)));
  const handleTrade=useCallback(async()=>{
    setTransactionError(null);
    if(!funded||!journey||!context||!quote||!balancesFresh||isPending||preparing)return;
    try{
      const scope=session.capture();
      if(home?.registryNumber){
        if(!walletClient||!address)throw new Error('Connect wallet to trade.');
        setHomePending(true);
        try{
          if(needsApproval)await approveHomeChainTrade(walletClient,home,address,getAddress(context.token),deployment!.spender,(1n<<256n)-1n);
          session.assertCurrent(scope,true);
          if(homeOrder.current!==context||!executableQuote(quote,context,Date.now()))throw new Error("Order changed.");
          const minimum=minimumOutput(quote.outputRaw,slippageBps);const receipt=await submitHomeChainTrade(walletClient,home,address,getAddress(context.router),deployment!.spender,getAddress(context.pool),getAddress(context.token),context.inputRaw,minimum,BigInt(Math.floor(Date.now()/1000)+360),quote.expiresAt,context.isBuy);const fill=homeTradeFill(receipt,{emitter:swapRecordWriter(deployment!),pool:getAddress(context.pool),account:address,isBuy:context.isBuy,amount:context.inputRaw,minimum});setRefresh(v=>v+1);setAmount('');setToastData({type:isBuy?'buy':'sell',inputAmount:formatUnits(context.inputRaw,isBuy?6:info?.decimals??0),inputSymbol:isBuy?'USDL':'Token',outputAmount:formatUnits(fill.amountOut,isBuy?info?.decimals??0:6),outputSymbol:isBuy?'Token':'USDL',newUsdlBalance:null,newTokenBalance:null,tokenName:'Token',txHash:receipt.transactionHash,feeRaw:fill.fee.toString(),feeAsset:{...tradeFeeAsset(context.isBuy,deployment!.usdl,getAddress(info!.token),info!.decimals),symbol:context.isBuy?'USDL':undefined},receiptHeight:receipt.blockNumber.toString(),historyUpdating:true});
        }finally{setHomePending(false);}
      }else{
        if(!prepared||prepared.quote!==quote||prepared.bps!==slippageBps)return;
        await prepared.submit(scope);
      }
      trackEvent('trade_submitted',{side:isBuy?'buy':'sell'});
    }catch(error){
      setTransactionError(isWalletRefusal(error)?failureReason(error):homeChainMessage(error));
    }finally{
      refreshAllowance(v => v + 1);
      if(needsApproval&&!prepared?.atomic)journey.requote();
    }
  },[journey,context,quote,funded,balancesFresh,isPending,preparing,session,home,walletClient,address,needsApproval,deployment,slippageBps,isBuy,info,prepared]);
  // Reuse a completed, account-bound instant quote in the click task.
  // Cold presets and approvals follow the normal review flow.
  const tryInstantBuy = (value: string) => {
    const inputRaw = parseAmount(value, 6).parsedRaw;
    if (!journey || !route?.isBuy || !inputRaw || inputRaw <= 0n || !walletReady ||
        home?.registryNumber !== 0 || !balancesFresh || isPending || activeBalance === null ||
        inputRaw > activeBalance || (!callerPayment && (allowance === null || allowance < inputRaw))) return false;
    const preset = journey.selectPreset({ ...route, inputRaw });
    if (!preset) return false;
    setTransactionError(null);
    void (async () => {
      try {
        const scope = session.capture();
        const order = await journey.prepareOrder(preset, slippageBps, allowance ?? 0n, scope.signal);
        await order.submit(scope);
        trackEvent('trade_submitted', { side: 'buy' });
      } catch (error) {
        setTransactionError(isWalletRefusal(error) ? failureReason(error) : homeChainMessage(error));
      } finally {
        refreshAllowance(v => v + 1);
      }
    })();
    return true;
  };
  const setSlippageBps=useCallback((bps:number)=>{if(!Number.isInteger(bps)||bps<1||bps>5000)return;setSlippage(bps);try{localStorage.setItem('sidiora:slippage:125',String(bps));}catch{}},[]);
  useEffect(()=>{try{const saved=localStorage.getItem('sidiora:slippage:125');if(saved&&/^\d+$/.test(saved)){const value=Number(saved);if(Number.isInteger(value)&&value>=1&&value<=5000)setSlippage(value);}}catch{}},[]);
  const switchToPaxeer=useCallback(async()=>{if(switching)return;setSwitching(true);setSwitchError(null);try{if(home?.registryNumber){if(!walletClient)throw new Error('Connect wallet to trade.');await ensureHomeChain(walletClient,home);}else await switchChainAsync({chainId:125});}catch(error){setSwitchError(homeChainMessage(error));}finally{setSwitching(false);}},[switchChainAsync,switching,home,walletClient]);
  useEffect(()=>{setSwitchError(null);},[chainId]);
  const handleSellPct=(pct:number)=>{if(tokenBalance!==null&&info&&Number.isInteger(pct)&&pct>=0&&pct<=100)setAmount(formatUnits(tokenBalance*BigInt(pct)/100n,info.decimals));};
  const handleMax=()=>{if(activeBalance!==null&&inputDecimals!==undefined)setAmount(formatUnits(activeBalance,inputDecimals));};
  const estOutput=quote&&info?formatUnits(quote.outputRaw,isBuy?info.decimals:6):null;let minOut:string|undefined;try{if(quote)minOut=minimumOutput(quote.outputRaw,slippageBps).toString();}catch{}
  return {tryInstantBuy,poolInspectionPending:!!provider&&!info&&!transactionError,balanceTimestamp,balanceError,balancesFresh,staleQuote,priceMoved,staleQuoteCause,quoteRequesting:preparing||state.quoteStatus==='requesting',retryQuote:()=>{setTransactionError(null);journey?.requote();setRefresh(v=>v+1);},refreshBalances:balances.refresh,deployment,isBuy,amount,setAmount,switchMode:(buy:boolean)=>{setIsBuy(buy);setAmount('');},tokenName:'Token',tokenAddress:info?.token??null,slippageBps,setSlippageBps,atomic:prepared?.atomic,sequential:prepared?.sequential,address,isConnected:isConnected&&onMarketChain&&!!deployment,walletConnected:isConnected,signedIn:walletReady,permit:prepared?.permit,permitReady:prepared?.permitReady,exactPermits,prompt:state.prompt,wrongNetwork:isConnected&&!!home&&!onMarketChain,deploymentUnavailable:!deployment||!home,switchToPaxeer,switching,switchError,usdlBalance,tokenBalance,usdlBalFmt:usdlBalance===null?null:formatUnits(usdlBalance,6),tokenBalFmt:tokenBalance===null||!info?null:formatUnits(tokenBalance,info.decimals),usdlDecimals:6,tokenDecimals:info?.decimals??0,inputDecimals:inputDecimals??0,hasAmount,parsedAmount,amountError:amountInput.errorCode,quote,estOutput,feeAmt:quote?.feeComponents.map(String).join(', ')??null,priceImpact:quote?quote.impactBps/100:null,feePercent:null,poolStats:null,needsApproval,approveConfirming:(state.prompt==='approval'||homePending)&&needsApproval&&!prepared?.sequential,approvalError:state.integrityError||state.storageError||(!deployment?'Attested trading deployment unavailable':undefined)||transactionError||state.quoteError,insufficientBalance:amountInput.errorCode==='insufficient_balance',quoteUnavailable:hasAmount&&(preparing||(!prepared&&home?.registryNumber===0)||!quote||activeBalance===null||!balancesFresh||!minOut),isPending,buyPending:isPending&&isBuy,sellPending:isPending&&!isBuy,handleTrade,handleSellPct,handleMax,handleSharePnl,toastData,setToastData,mintState,resetPnlMint,selectPnlFields,publishPnlCard,refreshPnlCard,revokePnlCard,pnlSnapshotId:portfolioSnapshot,canShare:!!portfolioRevision&&!!portfolioSnapshot,journey,journeyState:state,minOut,restrictions:info?.restrictions??['Trading limits unknown'],quoteAge:quote?Math.floor((quoteNow-quote.quotedAt)/1000):null};
}
