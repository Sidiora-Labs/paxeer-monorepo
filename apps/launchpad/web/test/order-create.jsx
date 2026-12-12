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
export default function FirstBuy(){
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
