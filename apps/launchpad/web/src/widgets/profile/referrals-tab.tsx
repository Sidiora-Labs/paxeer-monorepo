'use client';
import { outageMessage } from './portfolio-availability';
import { humanError } from '@/ui/primitives';
import {useRef,useState} from 'react';
import {pnlApiUrl} from '@/core/sdk-config';
import {accountRequest} from './account-transport';
import {usePrivateAccountQuery} from './use-private-account-query';
import { PayoutDetails, payoutAmount, type PayoutSummary } from '../rewards/payout-summary';
import {isSignedOutError} from '@/core/market/unsupported';
import {SignedOutState} from '@/ui/shared/signed-out-state';
interface Dashboard extends PayoutSummary {campaign:string;policyVersion:string;code:{code:string;campaign:string;policyVersion:string;attributionWindowSeconds:number}|null;consent:{consent:boolean;recordedAt:number};attributionWindowSeconds:number;clicks:number;boundAccounts:number;qualifiedActions:number;eligibleRaw:string;asset:string;settlement:{available:boolean;reason?:string;strategy:string;deploymentVersion:string}}
export default function ReferralsTab({walletAddress}:{walletAddress:string}){
 const [error,setError]=useState<string|null>(null);const [sharing,setSharing]=useState(false);const request=useRef<string | undefined>(undefined);const dashboard=usePrivateAccountQuery('referrals',signal=>accountRequest<Dashboard>(pnlApiUrl('/v2/me/referrals'), { signal }),[],walletAddress);const data=dashboard.data;
 async function issue(){if(sharing)return;setSharing(true);request.current??=crypto.randomUUID();try{await accountRequest(pnlApiUrl('/v2/me/referrals:issue-code'),{method:'POST',headers:{'Idempotency-Key':request.current},body:'{}'});await dashboard.refetch();setError(null);request.current=undefined;}catch(e){setError(humanError(e,"Couldn't create your referral link, try again"));}finally{setSharing(false);}}
 const origin=process.env.NEXT_PUBLIC_CANONICAL_ORIGIN;let url:string|null=null;if(origin&&data?.code&&/^[A-Za-z0-9_-]{1,128}$/.test(data.code.code)){try{const approved=new URL(origin);if(approved.protocol==='https:'&&approved.origin===origin.replace(/\/$/,''))url=`${approved.origin}/?ref=${encodeURIComponent(data.code.code)}`;}catch{}}
 if(!dashboard.owner||(dashboard.error&&isSignedOutError(dashboard.error)))return <SignedOutState title="Sign in to see your referrals" body="Only you can see your referrals."/>;
 if (dashboard.outage) return <p role="status" className="text-sm text-warning">{outageMessage}</p>;
 if (data && !data.campaign) return <section className="space-y-3 rounded-xl bg-surface-1 p-4"><h2>Referrals</h2><p>No referral campaign is open yet.</p></section>;
 const days = data && data.attributionWindowSeconds / 86400;
 return <section className="rounded-xl bg-surface-1 p-4 space-y-3 text-sm">
  <h2 className="text-base font-semibold">Referrals</h2>
  {dashboard.isPending && <p role="status">Loading referrals...</p>}
  {dashboard.error && <p role="alert">Referrals are unavailable right now. <button onClick={() => void dashboard.refetch()}>Try again</button></p>}
  {data && <>
   <p>Campaign {data.campaign} · referrals count for {days && days >= 1 ? `${days} ${days === 1 ? 'day' : 'days'}` : `${data.attributionWindowSeconds / 3600} hours`}</p>
   <p>You earn when people you refer trade. Clicks alone don't count.</p>
   <dl className="space-y-1">
    <div className="flex justify-between"><dt>Clicks</dt><dd>{data.clicks}</dd></div>
    <div className="flex justify-between"><dt>Sign-ups</dt><dd>{data.boundAccounts}</dd></div>
    <div className="flex justify-between"><dt>Qualifying trades</dt><dd>{data.qualifiedActions}</dd></div>
    <div className="flex flex-wrap justify-between"><dt>Eligible</dt><dd className="break-all">{payoutAmount(data.eligibleRaw)}</dd></div>
   </dl>
   <PayoutDetails summary={data} />
   {url?<a className="break-all" href={url}>{url}</a>:data.code?<p>Your referral link is not available yet.</p>:<button disabled={sharing} onClick={()=>void issue()}>{sharing?'Creating...':'Get referral link'}</button>}<p>Referral tracking: {data.consent.consent?'on':'off'}</p></>}{error&&<p role="alert">{error}</p>}</section>;
}
