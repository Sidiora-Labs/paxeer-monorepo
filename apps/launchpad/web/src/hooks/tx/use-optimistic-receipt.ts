'use client';
import { PAXEER_BLOCK_MS } from '@/core/chain-timing';
import { useEffect,useRef,useState } from 'react';
import { usePublicClient } from 'wagmi';
import type { Hash, Transaction, TransactionReceipt } from 'viem';
import { useMarketTopics } from '@/core/realtime/use-data-stream';
import { marketTopics } from '@/core/realtime/data-stream';
import { ReceiptRecoveryScheduler } from '@/widgets/trading/transaction-controls/recovery';
import { EvidenceIntegrityError, transactionFingerprint } from '@/widgets/trading/transaction-controls/providers';
export type OptimisticReceipt=TransactionReceipt;
/**
 * Read hint for the receipt query: the pools the transaction trades on. Their
 * public v2 topics market.trades.<pool> (core/api WS /v2/stream) carry each
 * committed Trade; a Trade whose position.transactionHash is this transaction
 * wakes the receipt recovery immediately. The hint never settles the hook: only
 * the chain receipt does.
 */
export interface StreamConfirm {poolAddress?:string|null;poolAddresses?:readonly(string|null|undefined)[];enabled?:boolean}
function tradeTxHash(payload:unknown):string|undefined{
  if(!payload||typeof payload!=='object')return;
  const position=(payload as {position?:unknown}).position;
  if(!position||typeof position!=='object')return;
  const hash=(position as {transactionHash?:unknown}).transactionHash;return typeof hash==='string'?hash:undefined;
}
function confirmTopics(confirm:StreamConfirm|undefined):string[]{
  const pools=[confirm?.poolAddress,...(confirm?.poolAddresses??[])].filter((pool):pool is string=>typeof pool==='string'&&/^0x[0-9a-fA-F]{40}$/.test(pool));
  return [...new Set(pools.map(pool=>marketTopics.trades(pool)))].sort();
}
export function useOptimisticReceipt(txHash:`0x${string}`|undefined,confirm?:StreamConfirm){
  const publicClient=usePublicClient({chainId:125});const scheduler=useRef<ReceiptRecoveryScheduler|undefined>(undefined);
  const [result,setResult]=useState<{hash?:string;receipt?:TransactionReceipt;error?:unknown;quarantined?:boolean;replacement?:'cancelled'|'changed_action'}>({});
  const original=useRef<{hash:Hash;transaction:Transaction}|undefined>(undefined);
  const retryRegistration=useRef<(()=>void)|undefined>(undefined);
  const submittedAt=useRef({hash:txHash,at:Date.now()});
  if(submittedAt.current.hash!==txHash)submittedAt.current={hash:txHash,at:Date.now()};const [clock,setClock]=useState(Date.now());
  useEffect(()=>{submittedAt.current={hash:txHash,at:Date.now()};setClock(Date.now());if(!txHash)return;const timer=setInterval(()=>setClock(Date.now()),500);return()=>clearInterval(timer);},[txHash]);
  useEffect(()=>{
    setResult({});original.current=undefined;if(!txHash||!publicClient)return;
    const signal=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;let tries=0;let canonical:TransactionReceipt|undefined;let registering=false;let registered=false;
    const recovery=new ReceiptRecoveryScheduler(async(attempt,abort)=>{
      const [chainId,receipt]=await Promise.all([
        publicClient.getChainId(),
        publicClient.getTransactionReceipt({hash:txHash}).catch(error=>{
          if(error instanceof Error&&/not found|could not be found/i.test(error.message))return undefined;
          throw error;
        }),
      ]);
      if(chainId!==125)throw new EvidenceIntegrityError('Receipt chain conflict');
      if(!receipt)return undefined;
      const block=await publicClient.getBlock({blockNumber:receipt.blockNumber});
      if(abort.aborted)return undefined;
      if(receipt.transactionHash.toLowerCase()!==attempt.txHash.toLowerCase()||block.hash!==receipt.blockHash)throw new EvidenceIntegrityError('Receipt integrity conflict');
      canonical=receipt;return receipt;
    });scheduler.current=recovery;
    const register=async()=>{
      if(document.hidden||registering||registered||signal.signal.aborted)return;
      registering=true;
      try{
        const transaction=await publicClient.getTransaction({hash:txHash});if(signal.signal.aborted)return;
        original.current={hash:txHash,transaction};
        recovery.watch({version:1,intentId:txHash,chainId:125,from:transaction.from,txHash,submittedAt:submittedAt.current.at,nonce:transaction.nonce,action:'receipt',actionFingerprint:transactionFingerprint(transaction.to??transaction.from,transaction.input,transaction.value)},update=>{if(signal.signal.aborted)return;if(update.receipt&&canonical)setResult({hash:txHash,receipt:canonical});else if(update.error)setResult({hash:txHash,error:update.error,quarantined:update.state==='quarantined'});});
        registered=true;
      }catch(error){if(signal.signal.aborted)return;setResult({hash:txHash,error});timer=setTimeout(()=>void register(),tries++<5?PAXEER_BLOCK_MS:10000);}finally{registering=false;}
    };
    const retry=()=>{if(registered)recovery.wake(txHash);else{clearTimeout(timer);void register();}};retryRegistration.current=retry;
    document.addEventListener('visibilitychange',register);
    void register();return()=>{document.removeEventListener('visibilitychange',register);if(retryRegistration.current===retry)retryRegistration.current=undefined;signal.abort();clearTimeout(timer);recovery.close();if(scheduler.current===recovery)scheduler.current=undefined;};
  },[txHash,publicClient]);
  const topics=confirmTopics(confirm);
  const hint=(payload:unknown)=>{const hash=tradeTxHash(payload);if(txHash&&hash?.toLowerCase()===txHash.toLowerCase())scheduler.current?.wake(txHash);};
  useMarketTopics(topics,{onSnapshot:snapshot=>{for(const entry of snapshot.topics)hint(entry.payload);},onEvent:event=>hint(event.payload),enabled:(confirm?.enabled??true)&&!!txHash&&topics.length>0});
  const inspectReplacement=async(hash:Hash)=>{
    const saved=original.current;
    if(!publicClient||!txHash||!saved||saved.hash!==txHash)throw new Error('Check the original transaction before its replacement.');
    if(!/^0x[0-9a-fA-F]{64}$/.test(hash)||hash.toLowerCase()===txHash.toLowerCase())throw new Error('Enter the replacement transaction ID.');
    const transaction=await publicClient.getTransaction({hash});
    const receipt=await publicClient.getTransactionReceipt({hash});
    const block=await publicClient.getBlock({blockNumber:receipt.blockNumber});
    if(await publicClient.getChainId()!==125||transaction.from.toLowerCase()!==saved.transaction.from.toLowerCase()||transaction.nonce!==saved.transaction.nonce||transaction.hash.toLowerCase()!==hash.toLowerCase()||receipt.transactionHash.toLowerCase()!==hash.toLowerCase()||block.hash!==receipt.blockHash)throw new EvidenceIntegrityError('Replacement does not match this transaction.');
    if(original.current!==saved)return;
    const changed=transactionFingerprint(transaction.to??transaction.from,transaction.input,transaction.value)!==transactionFingerprint(saved.transaction.to??saved.transaction.from,saved.transaction.input,saved.transaction.value);
    scheduler.current?.close();
    setResult(changed?{hash:txHash,replacement:transaction.to?.toLowerCase()===transaction.from.toLowerCase()&&transaction.input==='0x'&&transaction.value===0n?'cancelled':'changed_action'}:{hash:txHash,receipt});
  };
  const receipt=txHash&&result.hash===txHash?result.receipt:undefined;
  const replacement=result.hash===txHash?result.replacement:undefined;
  const state=replacement??(receipt?(receipt.status==='success'?'confirmed_success':'confirmed_reverted'):result.hash===txHash&&result.quarantined?'quarantined':!txHash?'idle':clock-submittedAt.current.at>=30000?'delayed':clock-submittedAt.current.at>=2000?'checking':'submitted');
  return {receipt,state,isOptimistic:false,error:result.hash===txHash?result.error:undefined,isPending:!!txHash&&!receipt&&!replacement,inspectReplacement,retry:()=>retryRegistration.current?.()};
}
