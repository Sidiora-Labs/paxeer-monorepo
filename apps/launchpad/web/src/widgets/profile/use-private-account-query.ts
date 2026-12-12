'use client';
import {receiptPortfolio} from './receipt-portfolio';
import type {TrackedPortfolio} from './account-transport';
import {onReceipt,type LiveFill} from '@/core/market/live-fill';
import {useEffect,useState,useMemo} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {accountSession,subscribeAccount} from './account-transport';
import {useAccountSession} from './use-account-session';
import {retryTransientOnly} from '@/core/transient-retry';
export function usePrivateAccountQuery<T>(name:string,load:()=>Promise<T>,selection:readonly string[]=[],wallet?:string,enabled=true) {
 const {session}=useAccountSession();const client=useQueryClient();
 const owner=!!session&&(!wallet||session.session.wallet.toLowerCase()===wallet.toLowerCase());
 const identity=owner&&session?[session.session.sessionId,session.session.wallet.toLowerCase(),'125',String(session.epoch)]:[];
 useEffect(()=>subscribeAccount(()=>{const scope=accountSession();void client.cancelQueries({predicate:q=>q.queryKey[0]==='private-account'&&(q.queryKey[1]!==scope?.session.sessionId||q.queryKey[4]!==String(scope?.epoch))});client.removeQueries({predicate:q=>q.queryKey[0]==='private-account'&&(q.queryKey[1]!==scope?.session.sessionId||q.queryKey[4]!==String(scope?.epoch))});}),[client]);
 const query=useQuery({queryKey:['private-account',...identity,name,...selection],queryFn:load,enabled:owner&&enabled,...retryTransientOnly,staleTime:name==='portfolio'?0:15000,refetchInterval:name==='portfolio'&&!selection[0]?1000:false,refetchOnWindowFocus:true,refetchOnReconnect:true});
 const [pending,setPending]=useState<LiveFill[]>([]);
 const first = owner && enabled && name==='portfolio' && !selection[0];
 const account = session?.session.wallet.toLowerCase();
 useEffect(()=>{
   setPending([]);
   if (!first) return;
   return onReceipt(fill=>{
     if (fill.row.sender.toLowerCase()===account) setPending(rows=>[...rows.slice(-99),fill]);
   });
 },[first,account,session?.epoch]);
 const data=useMemo(()=>{
   if(!first || !query.data || !pending.length) return query.data;
   return pending.reduce(receiptPortfolio,query.data as unknown as TrackedPortfolio) as T;
 },[first,query.data,pending]);
 return {...query,data:owner?data:undefined,owner,session};
}
