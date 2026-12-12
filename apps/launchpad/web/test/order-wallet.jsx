import { useState,useEffect,useMemo } from 'react'
import {createWalletClient,custom,encodeAbiParameters,maxUint256,zeroAddress} from 'viem'
import {generatePrivateKey,privateKeyToAccount} from 'viem/accounts'
import {inspectionResult} from '@/widgets/trading/transaction-controls/trade-inspection'
import {CORE_DEPLOYMENT as d, CORE_TRADE_EXECUTION_ROLES as roles} from '@/core/network/deployment'
const key=privateKeyToAccount(generatePrivateKey())
// Keep only the public address across a simulated pending launch reload.
const launch=new URLSearchParams(location.search).has('launch')
const restore=launch||new URLSearchParams(location.search).has('reload')
export const address=restore && sessionStorage.getItem(location.search) || key.address
if(restore)sessionStorage.setItem(location.search,address)
export const pool='0xfa2b0306ede61336115b7d396f5f97ed31203797'
const token='0x'+'11'.repeat(20)
const other='0x'+'22'.repeat(20)
const otherPool='0x'+'33'.repeat(20)
const params=new URLSearchParams(location.search)
let allowance=(params.has('first')||params.has('atomic'))?0n:maxUint256
const balance=100000000n
window.requests=[]
window.ethereum={async request({method,params:args}){
 window.requests.push({method,ms:performance.now()-window.start})
 if(method==='eth_chainId')return '0x7d'
 if(method==='eth_accounts')return [address]
 if(method==='wallet_getCapabilities')return params.has('atomic')?{'0x7d':{atomic:{status:'ready'}}}:{}
 if(method==='personal_sign'||method==='eth_sign')return key.signMessage({message:{raw:args[method==='personal_sign'?0:1]}})
 if(method.startsWith('eth_signTypedData'))return key.signTypedData(JSON.parse(args[1]))
 if(method==='wallet_sendCalls'){if(!args[0].atomicRequired||args[0].calls.length!==2)throw Error('bad batch');return {id:'test'}}
 if(method==='wallet_getCallsStatus')return {id:'test',status:200,atomic:true,chainId:'0x7d',receipts:[{status:'0x1',transactionHash:'0x'+'ab'.repeat(32)}]}
 if(method==='eth_sendTransaction'){
 if(window.rejectSend)throw Object.assign(new Error('User rejected the request.'),{code:4001})
 window.sent=args[0]
 return '0x'+(args[0].to.toLowerCase()===d.router.toLowerCase()?'ab':'cd').repeat(32)
 }
 throw new Error(method)
}}
import {installEmbedded} from './order-embedded'
if(params.has('embedded')&&!launch)installEmbedded(address,window.ethereum.request,()=>{allowance=maxUint256})
const wallet=createWalletClient({account:address,chain:{id:125},transport:custom({request:req=>window.ethereum.request(req)})})
const scope={account:address,chainId:125,signal:new AbortController().signal}
const sessions={capture:()=>scope,assertCurrent:()=>{}}
export const useWalletRuntime=()=>({sessions,session:{sessionEpoch:1}})
export const useAccountSession=()=>({session:{session:{wallet:address}}})
export const useAccount=()=>({address,isConnected:true,chainId:125})
export const useSwitchChain=()=>({})
export const useWalletClient=()=>({data:wallet})
export const impact=params.has('risk')?1100n:100n
const client={
 scope:()=>client,
 waitForTransactionReceipt:async({hash})=>{while(!window.confirmed)await new Promise(r=>setTimeout(r,20));allowance=maxUint256;return {transactionHash:hash,blockNumber:13n,status:"success"}},
 getChainId:async()=>125,getBlockNumber:async()=>12n,
 readContract:async({functionName})=>({getPoolMetadata:{creator:address,token},allowance,balanceOf:balance,quoteExactInput:{amountOut:20000000n,feeAmount:10000n,priceImpactBps:impact}}[functionName]),
 getStorageAt:async()=>d.roleIdentity.eventEmitter.implementationAddress,
 request:async({params:[call]})=>call.to?encodeAbiParameters([{type:'uint256'}],[balance]):encodeAbiParameters(inspectionResult,[{
   chainId:125n,height:12n,hashes:[...roles.map(role=>d.roleIdentity[role].runtimeHash),d.roleIdentity.eventEmitter.implementationHash],
   registered:true,owner:pool,token,tokenSize:1n,decimals:6,usdlDecimals:6,optical:zeroAddress,
   opticalHash:'0x'+'00'.repeat(32),limits:Array(6).fill('0x'),allowance,balance,output:20000000n,
 }]),
 call:async()=>({data:'0x'}),simulateContract:async request=>({request,result:true}),
 getTransaction:async()=>({...window.sent,input:window.sent.data,value:0n,nonce:1}),
}
export const usePublicClient=()=>client
export const usePoolSnapshot=()=>({data:{pool:{tokenAddress:token},token:{symbol:'SUN',decimals:6,decimalsQuality:'verified'},stats:null}})
export const useTokenMetadata=()=>({})
export const useCardMinter=()=>({state:{kind:'idle'}})
export const homeChainOfPool=async()=>({chainId:125,registryNumber:0})
export const marketWalletChain=h=>!!h
export const homeChainMessage=e=>e.message
export const getPaxeerRpcUrl=()=>'/'
export const trackEvent=()=>{}
export const dataApiUrl=()=>'/disabled'
export const decodeV2Contract=()=>({})
export const openAuthModal=()=>{window.dialogs++}
export default function Empty(){return null}
export const useOperations=()=>({})
export const useSwapTokenList=()=>({tokens:[{tokenAddress:token,poolAddress:pool,name:'Sun',symbol:'SUN'},{tokenAddress:other,poolAddress:otherPool,name:'Moon',symbol:'MOON'}]})
export const useSwapTokenSearch=()=>({tokens:[]})
export const createSwapNames=()=>({})
export const ROUTER_ADDRESS=d.router,LAUNCHPAD_ADDRESS=d.launchpadPrecompile
const refetch=()=>{}
export const useReadErc20Balance=()=>({data:balance,refetch})
export const useReadErc20Decimals=()=>({data:6,refetch})
export const useReadErc20Allowance=()=>({data:allowance,refetch})
export const useReadQuoterQuoteMultihop=({tokenIn})=>useMemo(()=>({isSuccess:true,dataUpdatedAt:Date.now(),refetch,data:[20000000n,1000000n,5000n,5000n,50n,50n,impact,...(tokenIn===token?[pool,otherPool]:[otherPool,pool])]}),[tokenIn])
export const useWriteRouterSwapTokenForToken=()=>{const [data,set]=useState();return {data,reset:()=>set(),writeContractAsync:async r=>{const hash=await wallet.writeContract(r);set(hash);return hash}}}
export const useWriteErc20Approve=useWriteRouterSwapTokenForToken
export const useOptimisticReceipt=hash=>{const [receipt,set]=useState();useEffect(()=>{if(!hash)return;const t=setInterval(()=>{if(window.confirmed){set({transactionHash:hash,status:'success'});clearInterval(t)}},50);return()=>clearInterval(t)},[hash]);return {receipt,isPending:!!hash&&!receipt}}
export function install(Provider){
 Object.assign(Provider.prototype,{
 verify:async()=>{},readBalance:async()=>balance,
 async readReceipt(a){
 while(!window.confirmed)await new Promise(r=>setTimeout(r,50))
 if(a.action==='approve')allowance=maxUint256
 else this.fills.set(a.txHash,{pool,isBuy:a.action==='buy',inputRaw:10000000n,outputRaw:20000000n,feeRaw:10000n,feeAsset:{address:token,decimals:6},tokenDecimals:6})
 return {transactionHash:a.txHash,blockNumber:13n,status:'success'}
 }
 })
}
export {client,wallet,token}
client.getBlock=async()=>({number:12n,hash:'0x'+'aa'.repeat(32)})
client.getTransactionReceipt=async({hash})=>({status:'success',blockNumber:12n,blockHash:'0x'+'aa'.repeat(32),transactionHash:hash})

export const useAuthModal=()=>({})
export const useSignMessage=()=>({})
export const useReadOpticalRegistryGetAllOpticals=()=>({data:[]})
