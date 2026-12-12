import {createPaxeerEIP1193Provider} from '@/core/wallet-sdk/embedded_sdk/embedded/eip1193'
import {maxUint256,toHex} from 'viem'

// Keep the real connector request boundary. Only replace the SDK and read RPC.
export function installEmbedded(address, record, onApproval) {
 const access_token=crypto.randomUUID()
 window.steps=[]
 const storageKey='fixture:'+address
 const sent=new Map(JSON.parse(sessionStorage.getItem(storageKey)||'[]'))
 const provider=createPaxeerEIP1193Provider({
  chainId:125,rpcUrl:'/mock',
  wallet:{
   onAuthStateChange:()=>()=>{},
   getSession:async()=>({user:{id:'fixture'},access_token}),
   getWallet:async()=>({wallet:{chain_id:125,address},chain:{id:125}}),
   async sendTransaction(tx){
    if(window.denyAction&&sent.size===1)throw Object.assign(new Error('Denied'),{status:403})
    const tx_hash=await record({method:'eth_sendTransaction',params:[{...tx,from:address}]})
    sent.set(tx_hash,tx)
    sessionStorage.setItem(storageKey,JSON.stringify([...sent]))
    return {address,chain_id:125,tx_hash}
   },
  },
  fetchImpl:async(_,init)=>{
   const {method,params}=JSON.parse(init.body)
   const hash=params[0], tx=sent.get(hash)
   const blockHash=toHex(1,{size:32})
   const result={
    eth_getTransactionCount:toHex(sent.size),
    eth_getTransactionReceipt:window.confirmed&&tx?{transactionHash:hash,blockNumber:'0xc',blockHash,from:address,to:tx.to,status:'0x1',logs:[]}:null,
    eth_getTransactionByHash:tx&&{from:address,to:tx.to,input:tx.data,chainId:'0x7d',hash},
    eth_getBlockByNumber:{hash:blockHash},
    eth_call:toHex(maxUint256),
   }[method]
   if(method==='eth_getTransactionReceipt'&&result&&tx.data.startsWith('0x095ea7b3'))onApproval?.()
   return {json:async()=>result===undefined?{error:{code:-32601,message:'Method not found'}}:{result}}
  },
 })
 window.ethereum={...provider,request(req){
  if(/send|sign/i.test(req.method))window.steps.push({method:req.method,ms:Math.round(performance.now()-window.start)})
  return provider.request(req)
 }}
}
