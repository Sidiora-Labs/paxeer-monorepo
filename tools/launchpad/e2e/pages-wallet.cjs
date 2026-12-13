// Loaded from LPW_OUT/chain. Keys stay in this Node process.
const { ethers } = require('ethers')
const slow = require('./slow-rpc.cjs')
const market = require('./market.json')
const origin = 'https://localhost:' + process.env.LPW_PORT
const provider = new ethers.JsonRpcProvider('http://127.0.0.1:18407',125,{batchMaxCount:1,cacheTimeout:-1})
let executor
async function smartWallet(signer) {
  if (!executor) {
    const source = `pragma solidity ^0.8.20;
    contract Wallet {
      function onERC721Received(address,address,uint256,bytes calldata) external pure returns (bytes4) { return 0x150b7a02; }
      function execute(address[] calldata dest, bytes[] calldata data) external {
        require(msg.sender == address(this));
        for(uint i; i<dest.length; i++) {
          (bool ok,bytes memory result) = dest[i].call(data[i]);
          if (!ok) assembly { revert(add(result,32), mload(result)) }
        }
      }
    }`
    const out = JSON.parse(require('solc').compile(JSON.stringify({
      language:'Solidity', sources:{'Wallet.sol':{content:source}},
      settings:{outputSelection:{'*':{'*':['abi','evm.bytecode']}}}
    }))).contracts['Wallet.sol'].Wallet
    executor = await new ethers.ContractFactory(out.abi,out.evm.bytecode,signer).deploy()
    await executor.waitForDeployment()
  }
  return executor
}
module.exports = async function recordingWallet(ctx, { grouped=false, record=()=>{}, prompt=async()=>false, submitted=()=>{} }={}) {
  const rpc = (method,...params)=>provider.send(method,params)
  if ((await rpc('eth_chainId'))!=='0x7d' ||
      !(await rpc('web3_clientVersion')).toLowerCase().includes('anvil') ||
      (await rpc('eth_getBlockByNumber','0x0',false)).hash!==market.genesis)
    throw Error('Expected this rig on private Anvil 125')
  const signer = ethers.Wallet.createRandom().connect(provider)
  const address = signer.address
  await rpc('anvil_setBalance',address,ethers.toQuantity(ethers.parseEther('100')))
  const token = new ethers.Contract(market.quote,['function mint(address,uint256)'],signer)
  await (await token.mint(address,100000000000n)).wait()
  const wallet = grouped ? await smartWallet(signer) : null
  let connected = false
  const batches = new Set()
  await ctx.exposeBinding('requestLocal', async ({frame,page},{method,params=[]})=>{
    if(new URL(frame.url()).origin!==origin || frame!==page.mainFrame())throw Error('Unexpected origin')
    const tx = params[0]
    const purpose = ({
      eth_accounts:'account',eth_requestAccounts:'connect',eth_chainId:'chain',
      wallet_requestPermissions:'connect permission',wallet_getCapabilities:'batch support',
      wallet_sendCalls:'grant and launch',wallet_getCallsStatus:'batch receipt',
      eth_sendTransaction:tx?.data?.startsWith('0x095ea7b3')?'grant':'launch',
      personal_sign:'message signature'
    })[method] || 'unsupported'
    record({source:'wallet',method,purpose})
    if(method==='eth_chainId')return '0x7d'
    if(method==='eth_requestAccounts')connected=true
    if(['eth_accounts','eth_requestAccounts'].includes(method))return connected?[address]:[]
    if(method==='wallet_getCapabilities')return grouped?{'0x7d':{atomic:{status:'ready'}}}:{}
    if(method==='wallet_getCallsStatus' && batches.has(tx)){
      const receipt = await rpc('eth_getTransactionReceipt',tx)
      return {id:tx,chainId:'0x7d',version:'2.0.0',atomic:true,status:!receipt?100:receipt.status==='0x1'?200:500,receipts:receipt?[receipt]:[]}
    }
    if(!connected || !['wallet_sendCalls','eth_sendTransaction','personal_sign'].includes(method))return {error:4200}
    if(!await prompt({page,purpose,method,address}))return {error:4001}
    if(method==='personal_sign')return signer.signMessage(ethers.getBytes(params[0]))
    if(tx.from.toLowerCase()!==address.toLowerCase() || Number(tx.chainId??125)!==125)throw Error('Wrong sender or chain')
    const batch = method==='wallet_sendCalls'
    const calls = batch ? tx.calls : [tx]
    if(calls.some(c=>![market.router,market.quote].some(a=>a.toLowerCase()===c.to.toLowerCase()) || BigInt(c.value||0)!==0n))throw Error('Outside local order')
    const nonce = Number(await rpc('eth_getTransactionCount',address,'pending'))
    const request = batch ? {
      type:4,to:address,
      data:wallet.interface.encodeFunctionData('execute',[calls.map(c=>c.to),calls.map(c=>c.data)]),
      authorizationList:[await signer.authorize({address:wallet.target,chainId:125,nonce:nonce+1})],
    } : {to:tx.to,data:tx.data}
    const sent = await signer.sendTransaction({...request,chainId:125,nonce,gasLimit:10000000n})
    if(batch)batches.add(sent.hash)
    submitted(sent.hash,purpose)
    return batch?{id:sent.hash}:sent.hash
  })
  await ctx.addInitScript(()=>{
    const events=new EventTarget()
    window.ethereum={isMetaMask:true,async request(args){
      const r=await window.requestLocal(args)
      if(r?.error)throw Object.assign(new Error(r.error===4001?'User rejected request':'Unsupported method'),{code:r.error})
      return r
    },on:(...args)=>events.addEventListener(...args),removeListener:(...args)=>events.removeEventListener(...args)}
  })
  await ctx.route('**/*',async route=>{
    const url=new URL(route.request().url())
    if(url.origin===origin)return route.continue()
    if(url.hostname==='rig.test' && ['18401','18402','18403','18404','18408'].includes(url.port)){
      const request = route.request()
      if(request.headers().origin && request.headers().origin!==origin)return route.abort()
      const cors = {
        'access-control-allow-origin':origin,
        'access-control-allow-credentials':'true',
        'access-control-allow-methods':'GET, POST, OPTIONS',
        'access-control-allow-headers':request.headers()['access-control-request-headers'] || 'content-type'
      }
      if(request.method()==='OPTIONS')return route.fulfill({status:204,headers:cors})
      const response=await route.fetch({url:'http://127.0.0.1:'+url.port+url.pathname+url.search,maxRedirects:0})
      return route.fulfill({response,headers:{...response.headers(),...cors}})
    }
    if(['127.0.0.1','rig.test'].includes(url.hostname) && url.port==='18407')return slow(route,origin,record)
    return route.abort()
  })
  return {address,provider}
}
