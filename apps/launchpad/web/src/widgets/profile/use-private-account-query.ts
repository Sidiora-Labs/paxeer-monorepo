'use client';
import {usePortfolioEvents} from './use-portfolio-events';
import {useEffect} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {accountSession,consumeInitialPortfolio,initialPortfolio,validatePortfolio,type TrackedPortfolio,subscribeAccount} from './account-transport';
import {useAccountSession} from './use-account-session';
import {retryTransientOnly} from '@/core/transient-retry';
import { portfolioRetry, readWithRecovery, usePortfolioOutage } from './portfolio-availability';

const portfolioReads = new Set(['portfolio', 'portfolio-history', 'history', 'rewards', 'rewards-cashback', 'referrals']);

export function usePrivateAccountQuery<T>(name:string,load:(signal?: AbortSignal)=>Promise<T>,selection:readonly string[]=[],wallet?:string,enabled=true) {
 const {session,recovery}=useAccountSession();const client=useQueryClient();
 const owner=!!session&&(!wallet||session.session.wallet.toLowerCase()===wallet.toLowerCase());
 const identity=owner&&session?[session.session.sessionId,session.session.wallet.toLowerCase(),'125',String(session.epoch)]:[];
 useEffect(()=>subscribeAccount(()=>{const scope=accountSession();void client.cancelQueries({predicate:q=>q.queryKey[0]==='private-account'&&(q.queryKey[1]!==scope?.session.sessionId||q.queryKey[4]!==String(scope?.epoch))});client.removeQueries({predicate:q=>q.queryKey[0]==='private-account'&&(q.queryKey[1]!==scope?.session.sessionId||q.queryKey[4]!==String(scope?.epoch))});}),[client]);
 const service = portfolioReads.has(name);
 const queryKey = ['private-account', ...identity, name, ...selection];
 const first = owner && enabled && name === 'portfolio' && !selection[0];
 const initial = first && session ? initialPortfolio(session) : undefined;
 const query = useQuery<T>({
   initialData: () => {
     if (!initial?.decoded || !session) return undefined;
     try { return validatePortfolio(initial.decoded as TrackedPortfolio, session) as Exclude<T, undefined>; }
     catch { return undefined; }
   },
   refetchOnMount: first ? query => !initial?.decoded && !query.getObserversCount() : true,
   queryKey,
   queryFn: context => service ? readWithRecovery(context.signal, load, bind) : load(),
   enabled: owner && enabled,
   ...(service ? portfolioRetry : retryTransientOnly),
   staleTime: name === 'portfolio' ? 0 : 15000,
   refetchOnWindowFocus: name !== 'portfolio' || !!selection[0],
   refetchOnReconnect: name !== 'portfolio' || !!selection[0],
 });
 const { outage, bind } = usePortfolioOutage(queryKey, service && owner && enabled);
 useEffect(() => {
   if (session && initial?.decoded && query.data !== undefined) consumeInitialPortfolio(session);
 }, [initial, query.data, session]);
 const data=usePortfolioEvents(first ? session?.session.wallet.toLowerCase() : undefined,session?.epoch,query.data,query.refetch);
 return {...query,...(outage ? { outage } : {}),data:owner?data:undefined,owner,session,
   ...(recovery === 'pending' ? { recovery } : {})};
}
