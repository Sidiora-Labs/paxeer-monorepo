'use client';
import { explorerTransactionUrl } from '@/core/explorer';
import { useArrival } from '@/core/referrals/arrival';
import { InvitedBy, InviteRow, type ReferralBinding } from '@/core/referrals/invite-row';
import { receiptTiming } from '@/core/chain-timing';
import './rewards-presentation.css';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {useAccount,usePublicClient} from 'wagmi';
import {formatEther,getAddress,type Hex} from 'viem';
import Link from 'next/link';
import { poolPath } from '@/core/app-foundation/navigation';
import { useTokenMetadataBatch } from '@/hooks/market/use-token-metadata';
import { displayCoinText } from '@/utils/coin-text';
import type { TokenMetadata } from '../home/types';
import { useRewardRefresh } from './use-reward-refresh';
import {ChevronDown,ArrowUpRight,Lock} from 'lucide-react';
import {connectorProvider,isWalletProvider,PaxeerWallet} from '@/core/wallet-sdk/client';
import {pnlApiUrl} from '@/core/sdk-config';
import type {Reward,RewardsResponse,RewardClaimResponse} from '../../../../../../sdk/launchpad/packages/production-contracts/src/types.gen';
import {Avatar,Button,DisclosureRow,EmptyState,ErrorState,FormField,KeyValueRow,SectionHeader,Skeleton,StatusBadge,humanErrorText} from '@/ui/primitives';
import {accountRequest,assertAccount,requireAccount} from '../profile/account-transport';
import type {AccountSession} from '../profile/account-transport';
import {usePrivateAccountQuery} from '../profile/use-private-account-query';
import {rewardAmountWords,rewardProgramTitle,rewardProgramView,rewardPrograms} from './reward-disclosure';
import {useRuntimeAuthority} from '@/core/runtime-authority';
import {isRewardClaimRejected,validatedRewardClaim} from './reward-claim-state';
import {useRewardClaimRecovery} from './reward-claim-recovery';
import {useAccountSession} from '../profile/use-account-session';
import {clearAccountSession} from '../profile/account-transport';
import {isSignedOutError} from '@/core/market/unsupported';
import {SignedOutState} from '@/ui/shared/signed-out-state';
import { PayoutDetails, type PayoutSummary } from './payout-summary';
import { CashbackLedger } from './cashback-ledger';
import { shortAddress } from '@/utils/format';
import { USDL_ADDRESS } from '@/core/network/contracts';
import { cn } from '@/lib/utils';
type Claim={scope:string;rewardId:string;kind:'cancelled'|'preparing'|'wallet'|'pending'|'confirmed'|'reverted'|'failed'|'uncertain';prepared?:RewardClaimResponse;hash?:Hex;error?:string};
const claimLabel:Record<Claim['kind'],string>={cancelled:'Claim cancelled in your wallet.',preparing:'Getting your claim ready...',wallet:'Confirm in your wallet',pending:'Claiming...',confirmed:'Claimed!',reverted:'Claim failed',failed:"Couldn't claim",uncertain:'Not sure if your claim went through'};
/** The reward programs in plain words; backend detail rides on title / data-technical outside production only. */
export function RewardProgramList({env,headingLevel=3}:{env?:string;headingLevel?:2|3}){const Heading=`h${headingLevel}` as const;return <div className="flex flex-col gap-3">{rewardPrograms.map(program=>{const view=rewardProgramView(program,env);return <article key={view.type} data-program={view.type} title={view.technical??undefined} data-technical={view.technical??undefined} className="sl-hairline p-3"><Heading className="text-sm font-semibold text-text">{view.title}</Heading><p className="mt-1 text-xs text-text-muted">{view.summary}</p><dl className="mt-1 flex flex-col"><KeyValueRow label="Status" value={view.status}/></dl></article>;})}</div>;}
/** The main action's fill: accent with dark text in every state, the same fill at reduced strength while it waits. */
export const rewardActionClass='h-10 min-h-10 rounded-sm px-4 font-semibold disabled:bg-accent disabled:text-on-accent disabled:opacity-60 aria-disabled:bg-accent aria-disabled:text-on-accent aria-disabled:opacity-60';
export function RewardAmountsTable({claimable,claimed,open=false,caption="Reward amounts in the coin's smallest unit"}:{claimable:string;claimed:string;open?:boolean;caption?:string}) {
 return <table className="col-span-2 min-w-0 table-fixed text-right max-sm:justify-self-end"><caption className="sr-only">{caption}</caption><thead className="sr-only"><tr><th scope="col">Claimable</th><th scope="col">Claimed</th></tr></thead><tbody><tr className="flex flex-col items-end"><td data-numeric data-reward-claimable className={cn('whitespace-nowrap text-base font-semibold tabular-nums',open?'text-success':'text-text')}>{claimable}</td><td data-numeric className="whitespace-nowrap text-sm tabular-nums text-text-muted"><span aria-hidden="true">Claimed </span>{claimed}</td></tr></tbody></table>;
}

/** Totals of the USDL rewards on the page as label-over-figure pairs; nothing when the page holds none. */
export function RewardTotals({rewards}:{rewards:Reward[]}) {
 const paid=rewards.filter(row=>row.assetAddress.toLowerCase()===USDL_ADDRESS.toLowerCase());
 if(paid.length===0)return null;
 const totals=rewardAmountWords(USDL_ADDRESS,paid.reduce((sum,row)=>sum+BigInt(row.claimableRaw),0n).toString(),paid.reduce((sum,row)=>sum+BigInt(row.claimedRaw),0n).toString());
 const open=paid.some(row=>BigInt(row.claimableRaw)>0n);
 return <dl data-reward-totals className="flex flex-wrap gap-x-8 gap-y-3 justify-between rounded-md border border-surface-3 bg-surface-1 p-4">
  <div data-reward-total className="flex min-w-0 flex-col gap-0.5"><dt className="text-xs text-text-muted">Claimable</dt><dd data-numeric className={cn('text-lg font-semibold tabular-nums',open?'text-success':'text-text')}>{totals.claimable}</dd></div>
  <div data-reward-total className="flex min-w-0 flex-col gap-0.5"><dt className="text-xs text-text-muted">Claimed</dt><dd data-numeric className="text-lg font-semibold tabular-nums text-text">{totals.claimed}</dd></div>
 </dl>;
}

/** The rewards in one hairline card: a sentence-case head row over 56px rows. */
export function RewardList({children}:{children:ReactNode}) {
 return <div data-reward-list className="min-w-0 rounded-md border border-surface-3 bg-surface-1 p-2">
  <div data-reward-head aria-hidden="true" className="flex items-center justify-between gap-3 px-2 pt-1 pb-2 text-xs text-text-muted"><span>Reward</span><span>Claimable</span></div>
  <ul className="flex flex-col gap-3">{children}</ul>
 </div>;
}

/** No rewards: one centred muted line inside the card, with the way to earn some. */
export function RewardsEmpty({headingLevel}:{headingLevel:2|3}) {
 const Heading=`h${headingLevel}` as const;
 return <div className="flex flex-col items-center gap-3 rounded-md border border-surface-3 bg-surface-1 px-4 py-8">
  <div data-rewards-empty className="text-center [unicode-bidi:plaintext] text-sm text-text-muted"><Heading className="inline font-normal">No rewards yet</Heading><span>. Cup prizes, creator fees and bounty payouts show up here as soon as you earn them</span></div>
  <Button href="/bounties" variant="secondary" size="sm">Browse bounties</Button>
 </div>;
}

type Payment = { transactionHash: string; amountRaw: string };
type CreatorMarket = {pool: string; token: string};
type CreatorRewards = RewardsResponse & { creatorMarkets?: Record<string,CreatorMarket>; recentClaims?: Record<string, Payment[]> };

function Referrals({level}: {level: 2 | 3}) {
 const Heading = `h${level}` as const;
 const arrival = useArrival();
 const query = usePrivateAccountQuery('referrals', () =>
  accountRequest<PayoutSummary & ReferralBinding & {campaign: string | null}>(pnlApiUrl('/v2/me/referrals')));
 return <section aria-label="Referrals" className="flex flex-col gap-2 rounded-md border border-surface-3 bg-surface-1 p-4 text-sm">
  <Heading className="text-base font-semibold">Referrals</Heading>
  {arrival && <InviteRow key={arrival.arrivalId} arrival={arrival} session={query.session} refresh={query.refetch}/>}
  <InvitedBy binding={query.data?.binding}/>
  {query.owner && query.isPending && <p role="status">Loading referrals...</p>}
  {query.isError && <Button variant="secondary" size="sm" onClick={()=>void query.refetch()}>Retry referrals</Button>}
  {query.data && (query.data.campaign ? <PayoutDetails refresh={query.refetch} summary={query.data}/> : <p className="text-text-muted [unicode-bidi:plaintext]">Payouts are not open yet.</p>)}
 </section>;
}

export interface RewardCardProps {
 market?: CreatorMarket;
 metadata?: TokenMetadata | null;
 payments?: Payment[];
 progress?: Claim['kind'];
 reward: Reward;
 headingLevel: 2 | 3;
 claimBlocked: boolean;
 waitingForSigner?: boolean;
 onClaim: (reward: Reward) => void;
}

export function RewardCard({reward:row,headingLevel,claimBlocked,waitingForSigner,onClaim,payments,progress,market,metadata}:RewardCardProps) {
 const Heading=`h${headingLevel}` as const;
 const claimable=BigInt(row.claimableRaw);
 const amounts=rewardAmountWords(row.assetAddress,row.claimableRaw,row.claimedRaw);
 const title=rewardProgramTitle(row.programId);
 const coin = market && row.programId==='creator_fees' ? market : undefined;
 const name = coin ? displayCoinText(metadata?.name, coin.token) : title;
 const symbol = metadata?.symbol?.trim() ? displayCoinText(metadata.symbol, coin?.token) : null;
 const eligible=row.programId==='creator_fees' && amounts.usdl && claimable>0n;
 const action = waitingForSigner ? 'Waiting for wallet' : progress==='wallet' ? 'Confirm' : progress==='pending' ? 'Pending' : progress==='preparing' ? 'Preparing' : 'Claim';
 return <><article data-reward-id={row.rewardId} className="grid reward-creator-row sm:flex min-h-list-row min-w-0 items-center gap-3 rounded-sm px-2 py-1.5 transition-colors duration-fast hover:bg-surface-2">
  <span data-reward-avatar className="inline-flex size-9 shrink-0"><Avatar src={metadata?.images?.logo} name={name} size="lg" shape="square" decorative className="size-9!"/></span>
  <div className="col-span-2 flex min-w-0 flex-1 flex-col">
   <Heading className="text-base font-semibold text-text">{coin ?
    <Link prefetch={false} href={poolPath(125,coin.pool)} className="reward-coin">{name}
     {symbol && <span className="text-sm text-text-muted">{symbol}</span>}
    </Link> : title}</Heading>
   <div data-reward-line className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-text-muted">
    {coin && <span>{title}</span>}
    <dl dir="auto" className="flex min-w-0 items-center gap-1">{amounts.usdl?<><dt>Paid in</dt><dd><span>USDL</span></dd></>:<><dt>Coin</dt><dd><span className="font-mono text-xs" title={row.assetAddress} aria-label={row.assetAddress}>{shortAddress(row.assetAddress)}</span></dd></>}</dl>
    <StatusBadge className="normal-case tracking-normal text-xs" status={claimable>0n?'open':'neutral'}>{claimable>0n?'Claimable':'Nothing to claim'}</StatusBadge>
   </div>
   {!amounts.usdl&&<p className="text-xs text-text-faint">Amounts are shown in the coin's smallest unit</p>}
  </div>
  <RewardAmountsTable claimable={amounts.claimable} claimed={amounts.claimed} open={claimable>0n} caption={amounts.usdl?'Reward amounts in USDL':undefined}/>
   {eligible && <Button variant="primary" size="md" className={cn(rewardActionClass,'shrink-0')} disabled={claimBlocked} onClick={()=>void onClaim(row)}>{action}</Button>}
 </article>
  {payments?.length ? <details className="reward-history rounded-sm bg-surface-2 text-sm text-text-muted" open>
   <summary className="cursor-pointer font-semibold text-text">Recent claims <ChevronDown size={16} aria-hidden/></summary>
   {payments.slice().reverse().map(({transactionHash,amountRaw})=>
    <a key={transactionHash} className="tabular-nums" href={explorerTransactionUrl(transactionHash) ?? undefined} target="_blank" rel="noopener noreferrer" title={transactionHash}>
     <span>{rewardAmountWords(row.assetAddress,amountRaw,'0').claimable}</span>
     <span>{shortAddress(transactionHash)} <ArrowUpRight size={16} aria-hidden/></span>
    </a>)}
  </details> : null}
 </>;
}
export interface RewardsViewProps{headingLevel?:1|2;titleClassName?:string}
export function prepareRewardClaim(rewardId:string,scope:AccountSession){return accountRequest<RewardClaimResponse>(pnlApiUrl('/v2/me/rewards:prepare-claim'),{method:'POST',headers:{'Idempotency-Key':crypto.randomUUID()},body:JSON.stringify({recipient:scope.session.wallet,rewardIds:[rewardId]})},scope);}
export default function RewardsView({headingLevel=1,titleClassName}:RewardsViewProps){
 const auth=useAccountSession();const {authority,unavailableReason}=useRuntimeAuthority();const wallet=useAccount();const publicClient=usePublicClient();const [claim,setClaim]=useState<Claim|null>(null);const [cursor,setCursor]=useState<string>();const operation=useRef(false);const [recoveryHash,setRecoveryHash]=useState('');const [programsOpen,setProgramsOpen]=useState(false);
 const lastRead = useRef(-Infinity);
 // Leave space on the shared 20-topic stream for other shell consumers.
 const rewards = usePrivateAccountQuery('rewards', () => {
  lastRead.current = performance.now();
  return accountRequest<CreatorRewards>(pnlApiUrl(`/v2/me/rewards?limit=12${cursor?`&cursor=${encodeURIComponent(cursor)}`:''}`));
 }, [cursor ?? '']);
 const scope=rewards.session;
 const recoveryState=useRewardClaimRecovery({scope,address:wallet.address,chainId:wallet.chainId,authority},publicClient);
 const restored=recoveryState.record;
 const current:Claim|null=claim?.scope===scope?.session.sessionId?claim:scope&&restored?{scope:scope.session.sessionId,rewardId:restored.rewardId,kind:restored.hash?'pending':'uncertain',prepared:restored.prepared,hash:restored.hash}:null;
 const {refetch}=rewards;
 const markets = rewards.data?.creatorMarkets ?? {};
 const coins = Object.values(markets);
 const metadata = useTokenMetadataBatch(coins.map(coin => coin.token));
 const refresh = useRewardRefresh(coins.map(coin => coin.pool.toLowerCase()), rewards.data?.watermark?.height,
  !cursor && wallet.chainId === 125 ? scope?.signal : undefined, refetch, lastRead);

 const recovery=recoveryState.recovery;
 useEffect(()=>{
  if(!scope || !recovery || !publicClient || !restored?.hash || operation.current) return;
  const hash=restored.hash;
  let stopped=false;
  const pending:Claim={scope:scope.session.sessionId,rewardId:restored.rewardId,kind:'pending',hash,prepared:restored.prepared};
  setClaim(pending);
  void (async()=>{
   try {
    const receipt=await publicClient.waitForTransactionReceipt({...receiptTiming,hash,timeout:120000});
    if(stopped)return;
    const result=await recovery.reconcile(undefined,receipt);
    if(stopped)return;
    assertAccount(scope);
    setClaim({...pending,kind:result.outcome});
    if(result.outcome==='confirmed') window.dispatchEvent(new Event('incipio:fees-claimed'));
    refresh(receipt.blockNumber);
   } catch {
    if(!stopped && !scope.signal.aborted)setClaim({...pending,kind:'uncertain'});
   }
  })();
  return ()=>{stopped=true;};
 },[scope,publicClient,recovery,restored,refresh]);

 async function prepare(row: Reward) {
  const recovery = recoveryState.recovery;
  if (!scope || !recovery || operation.current || claimBlocked) return;
  const attempt: Claim = {scope: scope.session.sessionId, rewardId: row.rewardId, kind: 'preparing'};
  operation.current = true;
  setClaim(attempt);
  let walletInvoked = false;
  let checkingNetwork = false;
  try {
   if (!wallet.connector || !publicClient || row.wallet.toLowerCase() !== scope.session.wallet.toLowerCase() ||
       row.programId !== 'creator_fees' || row.assetAddress.toLowerCase() !== USDL_ADDRESS.toLowerCase() ||
       BigInt(row.claimableRaw) <= 0n || recovery.restore()) throw new Error('Claim unavailable');
   const prepared = await prepareRewardClaim(row.rewardId, scope);
   const current = {...attempt, prepared};
   setClaim(current);
   const request=current.prepared.data.transactionRequest;
   assertAccount(scope);requireAccount(request.from);
   if(request.chainId!=='125'||wallet.chainId!==125||wallet.address?.toLowerCase()!==request.from.toLowerCase())throw new Error('Wallet identity or chain changed');
   if(!/^0x(?:[a-fA-F0-9]{2})*$/.test(request.data))throw new Error('Prepared calldata is invalid');
   const provider=await connectorProvider(wallet.connector);
   if(!isWalletProvider(provider))throw new Error('Wallet provider unavailable');
   const changed=()=>{clearAccountSession();};
   provider.on('accountsChanged',changed);provider.on('chainChanged',changed);provider.on('disconnect',changed);
   try {
    const signer=new PaxeerWallet(provider);
    await signer.assertChain();
    const accounts=await signer.getAccounts();
    if(!accounts.some(a=>a.toLowerCase()===request.from.toLowerCase()))throw new Error('Prepared account unavailable');
    assertAccount(scope);
    if(!authority||authority.expiresAt<=Date.now())throw new Error(unavailableReason??'Reward deployment authority unavailable');
    const router=authority.network.network.addresses.FeesRouter;
    if(!router)throw new Error('Fee settlement authority unavailable');
    const decoded=validatedRewardClaim(request,scope.session.wallet,router);
    if (row.rewardId !== `creator:${decoded.nftId}`) throw new Error("Prepared claim does not match selected reward");
    checkingNetwork = true;
    const head=await authority.network.committedHead(scope.signal);
    const preflight=await authority.preflight('nft_fees',{blockHash:head.hash,trader:getAddress(request.from),recipient:getAddress(request.from),nftId:decoded.nftId.toString()},scope.signal);
    if(preflight.executionPermitted!==true)throw new Error('Reward settlement is unavailable for this entitlement');
    assertAccount(scope);
    checkingNetwork = false;
    setClaim({...current,kind:'wallet'});
    walletInvoked=true;
    const pending=await recovery.broadcast(current.rewardId,current.prepared,provider);
    assertAccount(scope);
    const hash=pending.hash!;
    setClaim({...current,kind:'pending',hash});
    const receipt=await publicClient.waitForTransactionReceipt({...receiptTiming,hash,timeout:120000});
    const result=await recovery.reconcile(undefined,receipt);
    assertAccount(scope);
    setClaim({...current,hash:result.record.hash,kind:result.outcome});
    if (result.outcome === 'confirmed') window.dispatchEvent(new Event('incipio:fees-claimed'));
    if(cursor)setCursor(undefined);else refresh(receipt.blockNumber);
   } finally {
    provider.removeListener('accountsChanged',changed);provider.removeListener('chainChanged',changed);provider.removeListener('disconnect',changed);
   }
  } catch(e) {
   console.error('[rewards claim]',e);
   let saved;
   try{saved=recovery.restore();}catch(error){console.error('[rewards saved claim unavailable]',error);}
   const rejected=isRewardClaimRejected(e)&&!saved;
   if(!scope.signal.aborted)setClaim({...attempt,prepared:saved?.prepared,kind:rejected?'cancelled':walletInvoked?'uncertain':'failed',...(saved?.hash?{hash:saved.hash}:{}),error:rejected?undefined:walletInvoked?'Something went wrong. Check your wallet activity before trying again':checkingNetwork?"We couldn't verify this claim on the network. No transaction was sent.":"Couldn't claim, try again"});
  } finally {operation.current=false;}
 }

 async function reconcile() {
  const recovery=recoveryState.recovery;
  if(!scope||!current?.prepared||!recovery||operation.current)return;
  operation.current=true;
  try {
   assertAccount(scope);
   const result=await recovery.reconcile(current.hash??recoveryHash);
   assertAccount(scope);
   setClaim({...current,hash:result.record.hash,kind:result.outcome,error:undefined});
   if (result.outcome === 'confirmed') window.dispatchEvent(new Event('incipio:fees-claimed'));
   if(cursor)setCursor(undefined);else refresh();
  } catch(e) {
   console.error('[rewards recover claim]',e);
   if(!scope.signal.aborted)setClaim({...current,kind:'uncertain',error:"Couldn't check that transaction. Make sure the hash is right and try again"});
  } finally {operation.current=false;}
 }
 const subheadingLevel=headingLevel===1?2:3;const Subheading=`h${subheadingLevel}` as const;
 const claimBlocked=auth.waitingForSigner||!recoveryState.ready||operation.current||!!current&&['preparing','wallet','pending','uncertain'].includes(current.kind);
 const arrival = useArrival();
 if(!rewards.owner && arrival)return <section className="rewards-presentation mx-auto flex min-w-0 w-full max-w-3xl flex-col gap-3 py-3">
  <SectionHeader level={headingLevel} title="Rewards"/>
  <Referrals key="referrals" level={subheadingLevel}/>
 </section>;
 if(!rewards.owner)return <section className="rewards-presentation rounded-md border border-surface-3 bg-surface-1"><EmptyState headingLevel={headingLevel} icon={Lock} title="Sign in to see your rewards" body="Your rewards are private. Sign in with your wallet to see them" action={<Button variant="primary" size="md" className={rewardActionClass} loading={auth.authenticating} onClick={()=>void auth.authenticate()}>{auth.authenticating?'Signing in...':'Sign in'}</Button>}/>{auth.error&&<p role="alert" className="px-8 pb-6 text-center text-sm text-danger">{humanErrorText(auth.error,"Couldn't sign in, try again")}</p>}</section>;
 return <section data-account-view="rewards" data-entitlement-revision={rewards.data?.revision??undefined} aria-busy={rewards.isPending || undefined} className="rewards-presentation mx-auto flex min-w-0 w-full max-w-3xl flex-col gap-3 py-3">
  <SectionHeader level={headingLevel} titleClassName={titleClassName??(headingLevel===1?"text-xl font-semibold":"text-base font-semibold")} title="Rewards" description={headingLevel===1?<span data-rewards-subline className="block [unicode-bidi:plaintext] text-base text-text-muted">Claim creator fees with PAX for network fees. Cashback is paid automatically when active.</span>:"Claim creator fees with PAX for network fees. Cashback is paid automatically when active."}/>
  {arrival && <Referrals key="referrals" level={subheadingLevel}/>}
  <DisclosureRow id="reward-programs" label="How rewards are paid" open={programsOpen} onToggle={setProgramsOpen} className="rounded-md border border-surface-3 bg-surface-1 p-1">
   <RewardProgramList headingLevel={subheadingLevel}/>
  </DisclosureRow>
  {recoveryState.error&&<p role="alert" className="text-sm text-danger">{recoveryState.error}</p>}
  {rewards.data?.data.items.some(row => BigInt(row.claimableRaw)>0n)&&!auth.waitingForSigner&&!recoveryState.ready&&!recoveryState.error&&<p role="status" className="text-sm text-danger">{unavailableReason??'Reconnect your wallet on Paxeer to claim rewards'}</p>}
  {rewards.isPending&&<Skeleton variant="rows" rows={3} label="rewards" className="rounded-md border border-surface-3 bg-surface-1 p-4"/>}
  {rewards.error&&(isSignedOutError(rewards.error)?<SignedOutState headingLevel={subheadingLevel} title="Sign in to see your rewards" body="Sign in with your wallet to see your rewards again" className="rounded-md border border-surface-3 bg-surface-1"/>:<ErrorState headingLevel={subheadingLevel} title="Rewards can't load right now" message="Something went wrong, try again" onRetry={()=>void rewards.refetch()} className="rounded-md border border-surface-3 bg-surface-1"/>)}
  {rewards.data&&rewards.data.data.items.length===0&&<RewardsEmpty headingLevel={subheadingLevel}/>}
  {rewards.data&&rewards.data.data.items.length>0&&<RewardTotals rewards={rewards.data.data.items}/>}
  {rewards.data&&rewards.data.data.items.length>0&&<RewardList>{rewards.data.data.items.map(row=><li key={row.rewardId}><RewardCard reward={row} market={markets[row.rewardId]} metadata={metadata.data?.[markets[row.rewardId]?.token.toLowerCase()]} payments={rewards.data?.recentClaims?.[row.rewardId]} progress={current?.rewardId===row.rewardId?current.kind:undefined} headingLevel={subheadingLevel} claimBlocked={claimBlocked} waitingForSigner={auth.waitingForSigner} onClaim={prepare}/></li>)}</RewardList>}
  {(rewards.data?.nextCursor||cursor)&&<div className="flex flex-wrap gap-2">{rewards.data?.nextCursor&&<Button variant="secondary" size="sm" onClick={()=>setCursor(rewards.data?.nextCursor??undefined)}>Next page</Button>}{cursor&&<Button variant="ghost" size="sm" onClick={()=>setCursor(undefined)}>First page</Button>}</div>}
  {current&&<section data-claim-state={current.kind} data-claim-hash={current.hash} aria-live="polite" aria-label="Claim progress" className="flex flex-col gap-3 rounded-md border border-surface-3 bg-surface-1 p-4">
   {current.kind==='cancelled' ? <p className="text-sm text-text-muted">{claimLabel.cancelled}</p> :
   <Subheading className="text-base font-semibold text-text">{claimLabel[current.kind]}</Subheading>}
   {current.prepared&&<dl className="flex flex-col"><KeyValueRow label="Network fee (est.)" value={`${formatEther(BigInt(current.prepared.data.estimatedGasPaxRaw))} PAX`}/><KeyValueRow label="To" value={<span className="font-mono text-xs" title={current.prepared.data.transactionRequest.from} aria-label={current.prepared.data.transactionRequest.from}>{shortAddress(current.prepared.data.transactionRequest.from)}</span>}/><KeyValueRow label="Contract" value={<span className="font-mono text-xs" title={current.prepared.data.transactionRequest.to} aria-label={current.prepared.data.transactionRequest.to}>{shortAddress(current.prepared.data.transactionRequest.to)}</span>}/>{current.hash&&<KeyValueRow label="Transaction" value={<span className="font-mono text-xs" title={current.hash} aria-label={current.hash}>{shortAddress(current.hash)}</span>}/>}</dl>}
   {current.kind==='uncertain'&&<p role="alert" className="text-sm text-warning">We can't tell yet if your claim went through. Check your wallet activity, then check the transaction below before trying again</p>}
   {current.kind==='uncertain'&&<div className="flex flex-col gap-3">{!current.hash&&<FormField id="claim-recovery-hash" label="Transaction hash" mono inputProps={{value:recoveryHash,onChange:e=>setRecoveryHash(e.target.value),spellCheck:false,autoComplete:'off'}}/>}<div><Button variant="secondary" size="sm" disabled={operation.current||!recoveryState.ready} onClick={()=>void reconcile()}>Check transaction</Button></div></div>}
   {current.kind==='reverted'&&<p role="alert" className="text-sm text-danger">Claim reverted. Check your rewards.</p>}
   {current.error&&<p role="alert" className="text-sm text-danger">{current.error}</p>}
  </section>}
  <CashbackLedger headingLevel={subheadingLevel}/>
  {!arrival && <Referrals key="referrals" level={subheadingLevel}/>}
 </section>;
}
