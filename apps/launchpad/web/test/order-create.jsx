import {useEffect,useState,useSyncExternalStore} from 'react'
import {Button,FormField} from '@/ui/primitives'
import {displayCoinText} from '@/utils/coin-text'
import {formatTokenAmount,formatUsdl} from '@/utils/format'
import {formatUnits} from 'viem'
import {ChainCreationAdapter} from '@/widgets/create/creation-adapters'
import {CreationController} from '@/widgets/create/creation-controller'
import {productionTradeDeployment as trade} from '@/widgets/trading/transaction-controls/providers'
import {address,client,wallet,token,pool} from './order-wallet'

const params=new URLSearchParams(location.search)
const creator=address.toLowerCase()
const attempt={creator,tokenAddress:token,poolAddress:pool,state:'resolved',intentId:'local',purchaseState:'review_required',draft:{symbol:'SUN',firstBuyRaw:params.has('insufficient')?'200000000':'10000000'},deploymentRevision:trade.revision,createTxHash:'0x'+'12'.repeat(32)}
function createController(){
 const deployment={...trade,tradeDeployment:trade,usdlSpender:trade.spender,poolRegistry:trade.registry}
 const scope={creator,chainId:125,epoch:1}
 const chain=new ChainCreationAdapter(client,wallet,deployment,()=>scope)
 chain.assertChain=async()=>{}
 chain.resolve=async()=>attempt
 chain.approvalProof=async()=>{while(!window.confirmed)await new Promise(r=>setTimeout(r,20));return {receipt:{blockNumber:13n}}}
 let saved=attempt
 const storage={history:async()=>[structuredClone(saved)],put:async entry=>{saved=structuredClone(entry)},exclusively:fn=>fn()}
 return new CreationController(chain,storage,()=>{throw Error('signature')})
}
function TxLink({label}){return <span>{label}</span>}
function FirstBuy(){
 const [controller]=useState(createController)
 const state=useSyncExternalStore(controller.subscribe,()=>controller.state)
 const [slippage,setSlippage]=useState(100)
 const [error,setError]=useState('')
 const a=state.attempt||attempt
 const pricing={current:''}
 const perform=async fn=>{try{setError('');await fn()}catch(e){setError(e.message)}}
 useEffect(()=>{void perform(()=>controller.reviewPurchase(a.intentId,slippage));return ()=>controller.dispose()},[controller,slippage])
 const buyStep={status:a.purchaseState==='confirmed'?'done':'active'}
 const steps=[]
 // WIZARD_FIRST_BUY
 return <section className="space-y-3 rounded-md bg-surface-1 p-4"><h2>First buy</h2>{steps[4].body}<p role="status">{error||state.message}</p></section>
}

import {createPaxeerEIP1193Provider} from '@/core/wallet-sdk/embedded_sdk/embedded/eip1193'
import {CreationStorage} from '@/widgets/create/creation-storage'
import CreateWizard from '@/widgets/create/create-wizard'
import {CORE_DEPLOYMENT as deployment} from '@/core/network/deployment'
import {encodeAbiParameters,decodeFunctionData,encodeEventTopics,encodeFunctionResult,maxUint256,parseAbi} from 'viem'

export const useRuntimeAuthority=()=>({authority:{tradeDeployment:trade}})
export const useSearchParams=()=>params
export const useRouter=()=>({push:()=>{}})
export const Link=({href,children})=><a href={href}>{children}</a>

const abi=parseAbi([
 'function approve(address,uint256) returns (bool)',
 'function createMarket(string,string,uint8,address) returns (address,address,uint256)',
 'function multicall(bytes[]) returns (bytes[])',
 'function buy(address,uint256,uint256,uint256) returns (uint256)',
 'event MarketCreated(address indexed token,address indexed pool,address indexed creator,uint256 nftId,address optical)',
 'event Buy(address indexed pool,address indexed buyer,uint256 usdlIn,uint256 tokensOut)',
])
const hash='0x'+'ab'.repeat(32)
const blockHash='0x'+'aa'.repeat(32)
const zero='0x'+'00'.repeat(20)
const market=[token,pool,1n]
const output=97990396902n
const read=client.readContract
function installLaunch(){
 document.querySelector('main').style.maxWidth='none'
 ChainCreationAdapter.prototype.admitCreation=async()=>{}
 ChainCreationAdapter.prototype.waitForApprovalHead=async()=>{}
 CreationController.prototype.uploadLogo=async()=>{}
 let allowance=params.has('first')&&!sessionStorage.getItem(address)?0n:maxUint256
 client.readContract=async request=>({
  ...deployment,usdlAddress:deployment.usdl,decimals:6,creationFee:1000000n,allowance,
  virtualTokenDefault:1000000000000000n,virtualUsdlDefault:100000000000n,
  minFeeBps:30n,maxFeeBps:500n,baseFeeBps:100n,feeDecayRate:100n,
 }[request.functionName]??read(request))
 client.getGasPrice=async()=>1000000000n
 client.getBalance=async()=>10n**18n
 client.estimateContractGas=async()=>150000n
 client.estimateGas=async()=>240000n
 client.simulateContract=async request=>({request,result:request.functionName==='approve'?true:market})
 client.call=async()=>({data:encodeFunctionResult({abi,functionName:'multicall',result:[
  encodeFunctionResult({abi,functionName:'createMarket',result:market}),
  encodeFunctionResult({abi,functionName:'buy',result:output}),
 ]})})
 function operation({data,to}){
  const {functionName:name,args}=decodeFunctionData({abi,data})
  if(to.toLowerCase()!==(name==='approve'?deployment.usdl:deployment.router).toLowerCase())throw Error('wrong destination')
  if(name==='approve'){
   if(args[0].toLowerCase()!==trade.spender.toLowerCase())throw Error('wrong spender')
   allowance=args[1]
   if(allowance===maxUint256)sessionStorage.setItem(address,'approved')
   return 'approve '+(allowance===maxUint256?'max':allowance)
  }
  if(name==='multicall')return args[0].map(data=>operation({data,to})).join('+')
  if(name==='createMarket'){
   if(args[0]!=='Sun'||args[1]!=='SUN'||args[2]!==0||args[3]!==zero)throw Error('bad creation')
   if(allowance!==maxUint256)allowance-=1000000n
  }
  if(name==='buy'&&(allowance<args[1]||args[0].toLowerCase()!==pool||args[1]!==10000000n||args[2]<=0n||args[3]<=Date.now()/1000))throw Error('unprotected buy')
  return name
 }
 // Restore a launch made before first buys were included in multicall.
 if(params.has('legacy')){
  const previous={...attempt,chainId:125,metadataStatus:'metadata_pending',purchaseState:'failed',
   purchaseTxHash:hash,draft:{...attempt.draft,version:2,chainId:125,creator,draftId:'local',name:'Sun',
    description:'',tags:[],socialLinks:[],uploadRefs:[],feeStrategy:0,opticalSelection:'standard',updatedAt:Date.now()}}
  CreationStorage.prototype.history=async()=>[previous]
  CreationStorage.prototype.put=async()=>{}
  ChainCreationAdapter.prototype.resolve=async()=>previous
  window.confirmed=true
 }
 const provider=window.ethereum.request
 window.orders=[]
 window.ethereum.request=async req=>{
  const {method,params:[tx]=[]}=req
  if(method==='wallet_getCapabilities')return params.has('atomic')?{'0x7d':{atomic:{status:'ready'}}}:{}
  if(method==='eth_sendTransaction'||method==='wallet_sendCalls'){
   if(method==='wallet_sendCalls'&&(!tx.atomicRequired||tx.calls.length!==2))throw Error('bad batch')
   const calls=tx.calls??[tx]
   if(window.rejectSend)throw Object.assign(new Error('User rejected the request.'),{code:4001})
   window.orders.push({method,calls:calls.map(operation),ms:Math.round(performance.now()-window.start)})
   window.sent={...tx,...calls.at(-1),nonce:undefined,gas:undefined,value:undefined}
   sessionStorage.setItem('sent',JSON.stringify(window.sent,(_,v)=>typeof v==='bigint'?String(v):v))
   return tx.calls?{id:'test'}:calls[0].to.toLowerCase()===deployment.usdl.toLowerCase()?'0x'+'cd'.repeat(32):hash
  }
  if(method==='wallet_getCallsStatus')window.statusChecked=true
  if(method==='wallet_getCallsStatus'&&!window.confirmed)return {id:'test',status:100,chainId:'0x7d'}
  return provider(req)
 }
 if(params.has('embedded')){
  // Real bridge, with only its SDK and read RPC replaced.
  const record=window.ethereum.request
  window.ethereum=createPaxeerEIP1193Provider({
   chainId:125,rpcUrl:'/mock',
   wallet:{
    onAuthStateChange:()=>()=>{},
    getSession:async()=>({user:{id:'fixture'},access_token:crypto.randomUUID()}),
    getWallet:async()=>({wallet:{chain_id:125,address},chain:{id:125}}),
    sendTransaction:async tx=>({address,chain_id:125,tx_hash:await record({method:'eth_sendTransaction',params:[{...tx,from:address}]})}),
   },
   fetchImpl:async(_,init)=>({json:async()=>JSON.parse(init.body).method==='eth_getTransactionCount'
    ?{result:'0x'+window.orders.length.toString(16)}:{error:{code:-32601,message:'Method not found'}}}),
  })
 }
 window.sent=JSON.parse(sessionStorage.getItem('sent')||'null')
 client.getTransaction=async()=>({...window.sent,input:window.sent.data,chainId:125,value:0n,nonce:1})
 const log={transactionHash:hash,blockNumber:12n,blockHash}
 const logs=[{...log,logIndex:0,address:deployment.factory,topics:encodeEventTopics({abi,eventName:'MarketCreated',args:{token,pool,creator:address}}),data:encodeAbiParameters([{type:'uint256'},{type:'address'}],[1n,zero])},
 {...log,logIndex:1,address:deployment.router,topics:encodeEventTopics({abi,eventName:'Buy',args:{pool,buyer:address}}),data:encodeAbiParameters([{type:'uint256'},{type:'uint256'}],[10000000n,output])}]
 client.getTransactionReceipt=async({hash})=>({...log,transactionHash:hash,logs,status:window.reverted?'reverted':'success'})
 client.waitForTransactionReceipt=async req=>{
  window.receiptChecked=true
  while(!window.confirmed)await new Promise(r=>setTimeout(r,20))
  return client.getTransactionReceipt(req)
 }
}
if(params.has('launch'))installLaunch()
export default function CreateFixture(){return params.has('launch')?<CreateWizard/>:<FirstBuy/>}
