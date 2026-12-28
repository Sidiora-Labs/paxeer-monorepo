import { RefusedAfterApproval, spendRefusal } from '@/core/wallet-sdk/spend-refusal';
import { revertReason } from './launch-revert';
import { launchData, previewBuy, simulateLaunch, verifyLaunchBuy, type LaunchBuy } from './launch-order';
import type { LaunchAttempt } from './creation-storage';
import { receiptTiming } from '@/core/chain-timing';
import { orderNotSent, BatchFailed, approvalCall, checkAtomic, sendOrder, batchMode, sendAtomic } from '../trading/transaction-controls/order-wallet';
import { maxUint256, decodeEventLog, decodeFunctionData, encodeFunctionData, parseAbi, type Address, type Hex, type PublicClient, type WalletClient, type TransactionReceipt } from 'viem';
import { address, hash, raw, resolveCreation, verifyCost, type Deployment, type Receipt } from './creation-domain';
import { validateCreationDraft, type CreationDraftV2 } from './creation-storage';
import { KnownCapabilityAdmissionError, type ApprovalHeadWait, type CreationAdmissionStage, type CreationCapabilityAdmission } from './cap-admission';
import { ChainTradeProvider, productionTradeDeployment, transactionFingerprint, type TradeDeployment } from '../trading/transaction-controls/providers';
import { minimumOutput, type TradeContext } from '../trading/transaction-controls/domain';

// Two 310 ms blocks, measured from successful completion. In-flight work
// is shared by reference only with the same immutable review.
const PREPARATION_MS = 620;
const priceAbi = parseAbi(['function getPrice() view returns (uint256)']);
const erc20 = parseAbi(['function decimals() view returns (uint8)','function balanceOf(address) view returns (uint256)','function allowance(address,address) view returns (uint256)','function approve(address,uint256) returns (bool)']);
const routerAbi = parseAbi(['function createMarket(string name,string symbol,uint8 feeStrategy,address optical) returns (address tokenAddr,address poolAddr,uint256 nftId)','function buy(address pool,uint256 usdlAmountIn,uint256 minTokensOut,uint256 deadline) returns (uint256)','function factory() view returns (address)','function poolRegistry() view returns (address)','function protocolConfig() view returns (address)','function usdlAddress() view returns (address)']);
const configAbi = parseAbi(['function creationFee() view returns (uint256)','function usdlAddress() view returns (address)']);
const factoryAbi = parseAbi(['function treasury() view returns (address)','function usdlAddress() view returns (address)','function protocolConfig() view returns (address)','function poolRegistry() view returns (address)']);
const registryAbi = parseAbi(['function getPoolMetadata(address pool) view returns ((address creator,address token,address optical,uint256 nftId,uint256 createdAt,uint256 createdBlock))','function getPoolsByCreatorPage(address creator,uint256 offset,uint256 limit) view returns (address[])']);
const factoryEvent = parseAbi(['event MarketCreated(address indexed token,address indexed pool,address indexed creator,uint256 nftId,address optical)']);
export interface LaunchDeployment extends Deployment { protocolConfig: string; poolRegistry: string; quoter: string; opticalRegistry: string; tradeDeployment?: TradeDeployment }
export interface AccountScope { creator: string; chainId: number; epoch: number }
export interface FundingRead { callerPayment?: boolean; order?: { atomic: boolean; sequential?: boolean; buy?: LaunchBuy }; cost: ReturnType<typeof verifyCost>; balances: { usdl: string; pax: string; allowance: string }; blockHeight: string; blockHash: string; gasStage: 'approval' | 'creation'; observedAt: number }
export interface FirstPurchaseQuote { needsApproval?: boolean; atomic?:boolean; sequential?:boolean; feeRaw?:string; decimals?:number; pool: string; creator: string; amountInRaw: string; amountOutRaw: string; expiresAt: number; chainId: 125; priceImpactBps: number; blockHeight: string; blockHash: string; deploymentRevision: string; opticalRevision: string; slippageBps: number; minOutRaw: string; deadline: number; quoteId: string; accountEpoch: number }
export class KnownPurchaseNotSubmittedError extends Error {
 constructor(message:string,readonly cause:unknown){super(message);this.name='KnownPurchaseNotSubmittedError';}
}
export function purchaseSubmissionError(error:unknown):unknown {
 const refusal = spendRefusal(error);
 if (refusal) return new KnownPurchaseNotSubmittedError(refusal, error);
 let cause:unknown=error;for(let depth=0;depth<8&&cause&&typeof cause==='object';depth++){const known=cause as {code?:unknown;name?:unknown;cause?:unknown};if(known.code===4001||known.name==='UserRejectedRequestError')return new KnownPurchaseNotSubmittedError('Wallet rejected purchase. No transaction was submitted.',error);cause=known.cause;}return error;
}
export function creationFunding(read:FundingRead) {
 if(!read||!read.balances)return {state:'balance_loading',approvalTargetRaw:undefined};
 if(read.cost.protocolFeeRaw!=='1000000'||!Number.isSafeInteger(read.observedAt)||read.observedAt>Date.now()||Date.now()-read.observedAt>30000)return {state:'funding_unavailable',approvalTargetRaw:undefined};
 const needed=raw(read.cost.protocolFeeRaw)+raw(read.cost.optionalInitialBuyRaw);
 const state=raw(read.balances.usdl)<needed?'insufficient_usdl':raw(read.balances.pax)<raw(read.cost.gasEstimatePaxRaw)?'insufficient_gas':!read.callerPayment&&raw(read.balances.allowance)<(read.order?needed:raw(read.cost.protocolFeeRaw))?'approval_required':'signable';
 return {state,approvalTargetRaw:read.order?String(read.order.atomic?needed:maxUint256):read.cost.protocolFeeRaw};
}
export interface PurchaseCreationIdentity { txHash: string; token: string }
// Code pins are checked once per adapter session; a failed check is retried on next use.
class SessionPinnedTradeProvider extends ChainTradeProvider {
 private pinned?: Promise<void>;
 override async verify(blockNumber:bigint,signal?:AbortSignal) {
  signal?.throwIfAborted();
  if(!this.pinned){const check:Promise<void>=super.verify(blockNumber).catch((error:unknown)=>{if(this.pinned===check)this.pinned=undefined;throw error;});this.pinned=check;}
  await this.pinned;signal?.throwIfAborted();
 }
}
export const creationNotSent = 'Spending is still enabled, but the launch was not submitted. Try again to submit only the launch.';

export class ChainCreationAdapter {
 readonly trade: ChainTradeProvider;
 private deploymentCheck?: Promise<void>;
 constructor(readonly client: PublicClient, private wallet: WalletClient, readonly deployment: LaunchDeployment, private currentScope: () => AccountScope, private admission?:CreationCapabilityAdmission, private approvalHeadWait?:ApprovalHeadWait, private authorityValid?: () => boolean) {
  this.deployment=Object.freeze({...deployment});
  const authority=deployment.tradeDeployment??productionTradeDeployment;
  const tradeDeployment=Object.freeze({...authority,pins:Object.freeze(authority.pins.map(pin=>Object.freeze({...pin})))});
  if(tradeDeployment.revision!==deployment.revision||address(tradeDeployment.router)!==address(deployment.router)||address(tradeDeployment.usdl)!==address(deployment.usdl)||address(tradeDeployment.spender)!==address(deployment.usdlSpender)||address(tradeDeployment.registry)!==address(deployment.poolRegistry))throw new Error('Creation and trade deployment identities differ.');
  this.trade=new SessionPinnedTradeProvider(client,wallet,tradeDeployment);
 }
 // Deployment pins and wiring for the purchase path, verified once per session.
 private purchaseDeployment(signal?:AbortSignal):Promise<void> {
  signal?.throwIfAborted();
  if(!this.deploymentCheck){const check:Promise<void>=this.assertChain().catch((error:unknown)=>{if(this.deploymentCheck===check)this.deploymentCheck=undefined;throw error;});this.deploymentCheck=check;}
  return this.deploymentCheck;
 }
 private async purchaseRegistryEntry(pool:string,creator:string,blockNumber:bigint) {
  const entry=await this.client.readContract({address:this.deployment.poolRegistry as Address,abi:registryAbi,functionName:'getPoolMetadata',args:[address(pool) as Address],blockNumber});
  if(address(entry.creator)!==address(creator))throw new Error('Purchase pool does not belong to the reviewed creator.');address(entry.token);return entry;
 }
 scope(expected?:AccountScope) {
  const value=this.currentScope();
  if(value.chainId!==125 || address(value.creator)!==address(this.wallet.account?.address??value.creator) || (expected&&(value.epoch!==expected.epoch||address(value.creator)!==address(expected.creator)||value.chainId!==expected.chainId)))throw new Error('Wallet changed. Review this launch again.');
  return {...value,creator:address(value.creator)};
 }
 async assertWallet(expected:AccountScope) {
  const [accounts,chainId]=await Promise.all([this.wallet.getAddresses(),this.wallet.getChainId()]);if(chainId!==125||!accounts.some(value=>address(value)===address(expected.creator)))throw new Error('Wallet account or chain changed. Review again.');this.scope(expected);
 }
 async assertChain(signal?:AbortSignal) {
  signal?.throwIfAborted(); await this.trade.verify(await this.client.getBlockNumber(),signal); if(await this.client.getChainId()!==125 || await this.wallet.getChainId()!==125)throw new Error('Switch to chain 125.');
  const d=this.deployment;
  for(const value of [d.usdlSpender,d.router,d.factory,d.usdl,d.protocolConfig,d.poolRegistry,d.quoter,d.opticalRegistry])address(value);
  const block=await this.client.getBlock({blockTag:'latest'});if(block.number===null||!block.hash)throw new Error('Deployment block is unavailable.');
  const at={blockNumber:block.number};
  const [factory,registry,config,usdl,factoryUsdl,factoryConfig,factoryRegistry,treasury,configUsdl]=await Promise.all([
   this.client.readContract({address:d.router as Address,abi:routerAbi,functionName:'factory',...at}),
   this.client.readContract({address:d.router as Address,abi:routerAbi,functionName:'poolRegistry',...at}),
   this.client.readContract({address:d.router as Address,abi:routerAbi,functionName:'protocolConfig',...at}),
   this.client.readContract({address:d.router as Address,abi:routerAbi,functionName:'usdlAddress',...at}),
   this.client.readContract({address:d.factory as Address,abi:factoryAbi,functionName:'usdlAddress',...at}),
   this.client.readContract({address:d.factory as Address,abi:factoryAbi,functionName:'protocolConfig',...at}),
   this.client.readContract({address:d.factory as Address,abi:factoryAbi,functionName:'poolRegistry',...at}),
   this.client.readContract({address:d.factory as Address,abi:factoryAbi,functionName:'treasury',...at}),
   this.client.readContract({address:d.protocolConfig as Address,abi:configAbi,functionName:'usdlAddress',...at})]);
  if(address(factory)!==address(d.factory)||address(registry)!==address(d.poolRegistry)||address(config)!==address(d.protocolConfig)||address(usdl)!==address(d.usdl)||address(factoryUsdl)!==address(d.usdl)||address(configUsdl)!==address(d.usdl)||address(factoryConfig)!==address(d.protocolConfig)||address(factoryRegistry)!==address(d.poolRegistry))throw new Error('Verified deployment wiring changed. Creation is blocked.');
  address(treasury);
  if((await this.client.getBlock({blockNumber:block.number})).hash!==block.hash)throw new Error('Deployment block was reorganized.');
  signal?.throwIfAborted();
 }
 calldata(draft:CreationDraftV2) {
  const errors=validateCreationDraft(draft);if(Object.keys(errors).length)throw new Error('Invalid creation fields: '+Object.keys(errors).join(', '));
  if(draft.opticalSelection!=='standard')throw new Error('This optical preset requires an admitted parameter schema before creation.');
  return {address:this.deployment.router as Address,abi:routerAbi,functionName:'createMarket' as const,args:[draft.name,draft.symbol,draft.feeStrategy,'0x0000000000000000000000000000000000000000'] as readonly [string,string,number,Address],account:address(draft.creator) as Address};
 }
 async readFunding(draft:CreationDraftV2, expected:AccountScope, signal?:AbortSignal, order=false):Promise<FundingRead> {
  this.calldata(draft);if(address(draft.creator)!==address(expected.creator))throw new Error('Draft creator changed.');
  const d=this.deployment;
  await this.purchaseDeployment(signal);
  const block=await this.client.getBlock({blockTag:'latest'});
  this.scope(expected);if(block.number===null||!block.hash)throw new Error('Latest canonical block is unavailable.');
  const callerPayment = this.trade.deployment.callerPayment;
  const create = this.calldata(draft);
  const amount = order ? raw(draft.firstBuyRaw) : 0n;
  const [decimals,fee,usdl,pax,allowance,gasPrice,buy]=await Promise.all([
   this.client.readContract({address:d.usdl as Address,abi:erc20,functionName:'decimals',blockNumber:block.number}),
   this.client.readContract({address:d.protocolConfig as Address,abi:configAbi,functionName:'creationFee',blockNumber:block.number}),
   this.client.readContract({address:d.usdl as Address,abi:erc20,functionName:'balanceOf',args:[expected.creator as Address],blockNumber:block.number}),
   this.client.getBalance({address:expected.creator as Address,blockNumber:block.number}),
   callerPayment ? undefined : this.client.readContract({address:d.usdl as Address,abi:erc20,functionName:'allowance',args:[expected.creator as Address,d.usdlSpender as Address],blockNumber:block.number}),this.client.getGasPrice(),
   amount > 0n ? previewBuy(this.client, d, draft, create.args, block.number) : undefined]);
  verifyCost(d,{revision:d.revision,decimals:Number(decimals),feeRaw:String(fee),gasRaw:'0'},draft.firstBuyRaw);
  if(usdl<fee+raw(draft.firstBuyRaw))throw new Error('insufficient_usdl: USDL must cover the one USDL fee plus the selected first purchase.');
  if(pax===0n)throw new Error('insufficient_gas: Your USDL balance is sufficient, but PAX is required separately for network gas.');
  const target = fee + amount;
  const gasStage = allowance !== undefined && allowance < target ? 'approval' : 'creation';
  const account = expected.creator as Address;
  const mode = order && gasStage === 'approval' && await batchMode(this.wallet, account);
  const atomic = mode === 'atomic';
  const sequential = mode === 'sequential';
  const [gas,canonical] = await Promise.all([gasStage === 'approval'
    ? this.client.estimateContractGas({address:d.usdl as Address,abi:erc20,functionName:'approve',
        args:[d.usdlSpender as Address,order && !atomic ? maxUint256 : target],account})
    : buy ? this.client.estimateGas({ account, to: create.address,
        data: launchData(encodeFunctionData(create), draft.firstBuyRaw, buy) })
      : this.client.estimateContractGas(create),
      this.client.getBlock({blockNumber:block.number})]);
  const cost=verifyCost(d,{revision:d.revision,decimals:Number(decimals),feeRaw:String(fee),gasRaw:String(gas*gasPrice)},draft.firstBuyRaw);
  if(canonical.hash!==block.hash)throw new Error('Funding block was reorganized.');
  signal?.throwIfAborted();this.scope(expected);
  return {callerPayment,order: order ? Object.freeze({atomic,sequential,buy}) : undefined,cost,balances:{usdl:String(usdl),pax:String(pax),allowance:String(allowance ?? 0n)},blockHeight:String(block.number),blockHash:block.hash,gasStage,observedAt:Date.now()};
 }
 async approve(targetRaw:string,expected:AccountScope,draft?:CreationDraftV2,reviewExpiresAt?:number):Promise<string> {
  this.scope(expected);await this.assertChain();const d=this.deployment;
  const request=await this.client.simulateContract({address:d.usdl as Address,abi:erc20,functionName:'approve',args:[d.usdlSpender as Address,raw(targetRaw)],account:expected.creator as Address});
  await this.assertWallet(expected);if(draft){if(targetRaw!=='1000000')throw new Error('Creation approval must match the exact protocol fee.');await this.admitCreation(draft,expected,'approval');}if(reviewExpiresAt!==undefined&&Date.now()>=reviewExpiresAt)throw new Error('Creation review expired before approval dispatch.');this.scope(expected);return this.wallet.writeContract({...request.request,chain:this.wallet.chain,account:expected.creator as Address});
 }
 async approvalProof(txHash:string,targetRaw:string,expected:AccountScope) {
  const receipt=await this.client.waitForTransactionReceipt({...receiptTiming,hash:hash(txHash) as Hex,timeout:30000});this.scope(expected);
  if(receipt.status!=='success')throw new Error('Approval reverted. Creation has not been submitted.');
  const [block,tx,allowance]=await Promise.all([
   this.client.getBlock({blockNumber:receipt.blockNumber}),
   this.client.getTransaction({hash:receipt.transactionHash}),
   this.client.readContract({address:this.deployment.usdl as Address,abi:erc20,functionName:'allowance',args:[expected.creator as Address,this.deployment.usdlSpender as Address],blockNumber:receipt.blockNumber}),
  ]);
  if(block.hash!==receipt.blockHash)throw new Error('Approval is no longer canonical.');
  if(tx.chainId!==125||address(tx.from)!==address(expected.creator)||!tx.to||address(tx.to)!==address(this.deployment.usdl)||tx.input!==encodeFunctionData({abi:erc20,functionName:'approve',args:[this.deployment.usdlSpender as Address,raw(targetRaw)]}))throw new Error('Approval transaction does not match the reviewed amount and spender.');
  if(receipt.transactionHash.toLowerCase()!==hash(txHash))throw new Error('Approval hash changed.');
  if(allowance!==raw(targetRaw))throw new Error('Mined approval allowance is insufficient.');
  if((await this.client.getBlock({blockNumber:receipt.blockNumber})).hash!==receipt.blockHash)throw new Error('Approval is no longer canonical.');this.scope(expected);
  return {receipt,allowanceRaw:String(allowance)};
 }
 async waitForApprovalHead(blockNumber:bigint,signal?:AbortSignal):Promise<void> {
  await this.approvalHeadWait?.(blockNumber,signal);
 }
 async admitCreation(draft:CreationDraftV2,expected:AccountScope,stage:CreationAdmissionStage='creation') {
  try{this.scope(expected);if(!this.admission)throw new Error('Runtime creation authority is unavailable. No wallet request was sent.');await this.admission(draft,expected,stage);this.scope(expected);}
  catch(error){if(error instanceof KnownCapabilityAdmissionError)throw error;throw new KnownCapabilityAdmissionError(error instanceof Error?error.message:'Creation admission failed before wallet dispatch.',error);}
 }
 async sendCreation(draft:CreationDraftV2,expected:AccountScope,reviewExpiresAt?:number):Promise<string> {
  const request=await (async()=>{
   try{
    this.scope(expected);await this.assertChain();
    const fresh=await this.readFunding(draft,expected);if(creationFunding(fresh).state!=='signable')throw new Error('Creation funding changed. Review again.');
    const simulation=await this.client.simulateContract(this.calldata(draft));await this.assertWallet(expected);
    await this.admitCreation(draft,expected);
    if(reviewExpiresAt!==undefined&&Date.now()>=reviewExpiresAt)throw new Error('Creation review expired before wallet dispatch.');
    return {...simulation.request,chain:this.wallet.chain,account:expected.creator as Address};
   }catch(error){if(error instanceof KnownCapabilityAdmissionError)throw error;throw new KnownCapabilityAdmissionError(error instanceof Error?error.message:'Creation was blocked before wallet dispatch.',error);}
  })();
  try{return await this.wallet.writeContract(request)}catch(error){let cause:unknown=error;for(let depth=0;depth<8&&cause&&typeof cause==='object';depth++){const known=cause as {code?:unknown;name?:unknown;cause?:unknown};if(known.code===4001||known.name==='UserRejectedRequestError')throw new KnownCapabilityAdmissionError('Wallet rejected creation. No transaction was submitted.',error);cause=known.cause;}throw error;}
 }
 async checkBatch(id: string, scope: AccountScope, sequential = false) {
   this.scope(scope);
   return this.creationBatch(checkAtomic(this.wallet, scope.creator as Address, id, undefined, sequential), scope.creator);
 }
 private async creationBatch(pending: Promise<Hex>, creator: string) {
   try {
     return await pending;
   } catch (error) {
     if (!(error instanceof BatchFailed)) throw error;
     if (error instanceof RefusedAfterApproval) throw new RefusedAfterApproval(error.reason, creationNotSent, error);
     if (error.message === orderNotSent) throw new BatchFailed(creationNotSent, { cause: error });
     // Only diagnose a failed atomic batch after checkAtomic validates its identity.
     const result = error.cause as { atomic?: boolean; receipts?: { status: string; transactionHash: Hex; revertData?: Hex }[] } | undefined;
     const failed = result?.atomic && result.receipts?.length === 1 ? result.receipts[0] : undefined;
     if (failed?.status !== '0x0' || !/^0x[0-9a-f]{64}$/i.test(failed.transactionHash)) throw error;
     const reason = revertReason({ data: failed.revertData }) ??
       await this.replayBatch(failed.transactionHash, creator).catch(() => undefined);
     if (reason) throw new BatchFailed(reason, { cause: error });
     throw error;
   }
 }
 private async replayBatch(tx: Hex, creator: string) {
   const [receipt, transaction] = await Promise.all([
     this.client.getTransactionReceipt({hash: tx}), this.client.getTransaction({hash: tx}),
   ]);
   if (receipt.status !== 'reverted' || receipt.transactionHash !== tx || transaction.hash !== tx ||
       transaction.blockHash !== receipt.blockHash || !transaction.to || address(transaction.from) !== address(creator) ||
       transaction.chainId !== 125) return;
   try {
     await this.client.call({ account: transaction.from, to: transaction.to, data: transaction.input,
       value: transaction.value, blockHash: receipt.blockHash, requireCanonical: true });
   } catch (error) {
     return revertReason(error);
   }
 }
 private preparation?: {
   read: FundingRead;
   draft: CreationDraftV2;
   scope: AccountScope;
   ready: Promise<void>;
   completed?: number;
 };

 // Only frozen controller reviews can share work. Never cache a wallet send.
 async warmOrder(draft: CreationDraftV2, scope: AccountScope, read: FundingRead) {
   if (!read.order || !Object.isFrozen(read) || !Object.isFrozen(draft) || !Object.isFrozen(scope)) return;
   this.scope(scope);
   const previous = this.preparation;
   if (previous && previous.read === read && previous.draft === draft && previous.scope === scope &&
       (previous.completed === undefined || (Date.now() >= previous.completed && Date.now() - previous.completed < PREPARATION_MS))) {
     return previous.ready;
   }
   const entry: NonNullable<typeof this.preparation> = {
     read, draft, scope, ready: this.checkOrder(draft, scope, read),
   };
   this.preparation = entry;
   try {
     await entry.ready;
     entry.completed = Date.now();
   } catch (error) {
     if (this.preparation === entry) this.preparation = undefined;
     throw error;
   }
 }

 private orderCalls(draft: CreationDraftV2, scope: AccountScope, read: FundingRead) {
   const plan = creationFunding(read);
   const account = scope.creator as Address;
   const create = this.calldata(draft);
   const order = read.order;
   if (!order || !!order.buy !== (draft.firstBuyRaw !== '0') ||
       !['approval_required', 'signable'].includes(plan.state)) throw new Error('Refresh launch funding.');
   const call = { to: create.address, data: launchData(encodeFunctionData(create), draft.firstBuyRaw, order.buy) };
   const approval = plan.state === 'approval_required'
     ? approvalCall(this.deployment.usdl as Address, this.deployment.usdlSpender as Address, raw(plan.approvalTargetRaw!))
     : undefined;
   return { plan, order, call, approval, account, create };
 }
 private async checkOrder(draft: CreationDraftV2, scope: AccountScope, read: FundingRead) {
   const { plan, order, call, approval, account, create } = this.orderCalls(draft, scope, read);
   // The committed head cannot simulate a pull before the wallet batch grants
   // allowance. Use its approval-stage admission and verify inclusion before sequential execution.
   const simulate = async () => {
     if (approval) {
       const result = await this.client.simulateContract({ address: approval.to, abi: erc20,
         functionName:'approve', args:[this.deployment.usdlSpender as Address, raw(plan.approvalTargetRaw!)], account });
       if (!result.result) throw new Error('USDL approval refused.');
     } else if (order.buy) {
       await simulateLaunch(this.client, create.address, account, call.data, order.buy);
     } else await this.client.simulateContract(create);
   };
   const checks: Promise<unknown>[] = [
     simulate(), this.admitCreation(draft, scope, approval ? 'approval' : 'creation'),
   ];
   if (Date.now() - read.observedAt >= PREPARATION_MS) {
     const d = this.deployment;
     checks.push(this.client.readContract({ address: d.protocolConfig as Address, abi: configAbi,
       functionName: 'creationFee' }).then(fee => {
       if (fee !== raw(read.cost.protocolFeeRaw)) throw new Error('Creation fee changed. Review again.');
     }));
     checks.push(this.client.readContract({ address: d.usdl as Address, abi: erc20,
       functionName: 'balanceOf', args: [account] }).then(balance => {
       if (balance < raw(read.cost.protocolFeeRaw) + raw(draft.firstBuyRaw)) throw new Error('insufficient_usdl');
     }));
     if (!read.callerPayment) checks.push(this.purchaseAllowance(account).then(allowance => {
       const needed = raw(read.cost.protocolFeeRaw) + raw(draft.firstBuyRaw);
       if ((raw(allowance) < needed) !== !!approval) throw new Error('USDL allowance changed. Review again.');
     }));
   }
   await Promise.all(checks);
   this.scope(scope);
 }
 async prepareOrder(draft: CreationDraftV2, scope: AccountScope, read: FundingRead) {
   const canReuse = Object.isFrozen(read) && Object.isFrozen(draft) && Object.isFrozen(scope);
   await Promise.all([this.assertWallet(scope), canReuse
     ? this.warmOrder(draft, scope, read) : this.checkOrder(draft, scope, read)]);
   this.preparation = undefined;
   this.scope(scope);
   const { order, call, approval, account } = this.orderCalls(draft, scope, read);
   return (submitted: (id: string) => void) => {
     this.scope(scope);
     if (this.authorityValid && !this.authorityValid())
       throw new KnownCapabilityAdmissionError('Creation authority expired.');
     return approval && (order.atomic || order.sequential)
       ? this.creationBatch(sendAtomic(this.wallet, account, [approval, call], submitted, order.sequential), account)
       : sendOrder(this.wallet, account, approval ?? call);
   };
 }
 async resolve(txHash:string,creator:string,signal?:AbortSignal,expectedDraft?:CreationDraftV2,attempt?:LaunchAttempt, mined?:TransactionReceipt) {
  const tx=hash(txHash) as Hex;
  const [receipt]=await Promise.all([mined ?? this.client.getTransactionReceipt({hash:tx}), this.purchaseDeployment(signal)]);
  signal?.throwIfAborted();
  const batch = attempt?.batchId && !attempt.sequential;
  if(receipt.transactionHash.toLowerCase()!==tx)throw new Error('Creation receipt is not canonical.');
  const events:Receipt['events']=[];
  for(const log of receipt.logs) {
   if(log.removed || address(log.address)!==address(this.deployment.factory))continue;
   let decoded;try{decoded=decodeEventLog({abi:factoryEvent,data:log.data,topics:log.topics,strict:true})}catch{continue}
   if(decoded.eventName==='MarketCreated')events.push({transactionHash:log.transactionHash,emitter:log.address,creator:decoded.args.creator,pool:decoded.args.pool,token:decoded.args.token,logIndex:log.logIndex,blockHeight:String(log.blockNumber),blockHash:log.blockHash});
  }
  const candidate = events.find(e => e.transactionHash === tx && address(e.creator) === address(creator));
  const lookup = (pool:string) => this.client.readContract({address:this.deployment.poolRegistry as Address,
    abi:registryAbi,functionName:'getPoolMetadata',args:[pool as Address],blockHash:receipt.blockHash,requireCanonical:true});
  const [canonical,transaction,entry]=await Promise.all([
   this.client.getBlock({blockNumber:receipt.blockNumber}),
   batch ? undefined : this.client.getTransaction({hash:tx}),
   candidate ? lookup(candidate.pool) : undefined,
  ]);
  if(canonical.hash!==receipt.blockHash)throw new Error('Creation receipt is not canonical.');
  // A smart account may wrap the router call in an EntryPoint transaction.
  // Bind the wallet batch to its final receipt and require factory + registry proof below.
  if(batch) {
    if (!expectedDraft || attempt?.createTxHash !== tx || address(expectedDraft.creator)!==address(creator))
      throw new Error('Creation batch scope does not match.');
  } else {
    if(!transaction?.to||address(transaction.to)!==address(this.deployment.router)||address(transaction.from)!==address(creator)||transaction.chainId!==125)throw new Error('Creation transaction scope does not match.');
    if(expectedDraft) {
      const expected = launchData(encodeFunctionData(this.calldata(expectedDraft)),expectedDraft.firstBuyRaw,attempt?.launchBuy);
      if(transaction.input!==expected)throw new Error('Creation receipt does not match the saved reviewed draft.');
    } else {
      const input=decodeFunctionData({abi:routerAbi,data:transaction.input});
      if(input.functionName!=='createMarket'||input.args[3]!=='0x0000000000000000000000000000000000000000'||Number(input.args[2])>3)throw new Error('Receipt is not an admitted createMarket transaction.');
    }
  }
  if (receipt.status === 'reverted' && !batch && transaction?.to) {
    // Receipts have no revert data. Replay the exact input against this
    // block for a diagnostic only, never to infer inclusion or retry a send.
    try {
      await this.client.call({ account: transaction.from, to: transaction.to,
        data: transaction.input, blockNumber: receipt.blockNumber });
    } catch (error) {
      const reason = revertReason(error);
      if (reason) throw new Error('creation_reverted', { cause: reason });
    }
  }
  if(events.length===0&&receipt.status==='success') {
   const fallback=await this.client.getLogs({address:this.deployment.factory as Address,fromBlock:receipt.blockNumber,toBlock:receipt.blockNumber});
   for(const log of fallback) {
    if(!log.transactionHash||!log.blockHash||log.blockNumber===null||log.logIndex===null||log.transactionHash.toLowerCase()!==tx||log.blockHash!==receipt.blockHash)continue;
    let decoded;try{decoded=decodeEventLog({abi:factoryEvent,data:log.data,topics:log.topics,strict:true})}catch{continue}
    if(decoded.eventName==='MarketCreated'&&address(decoded.args.creator)===address(creator))events.push({transactionHash:log.transactionHash,emitter:log.address,creator:decoded.args.creator,pool:decoded.args.pool,token:decoded.args.token,logIndex:log.logIndex,blockHeight:String(log.blockNumber),blockHash:log.blockHash});
   }
  }
  const data:Receipt={chainId:125,transactionHash:receipt.transactionHash,status:receipt.status,events,blockHeight:String(receipt.blockNumber),blockHash:receipt.blockHash};
  const resolved = await resolveCreation(data,{hash:tx,creator,factory:this.deployment.factory},async(pool,block)=>{
   const registered = entry && candidate?.pool === pool ? entry : await lookup(pool);
   // The registry call itself is pinned to the canonical receipt hash (EIP-1898).
   if(canonical.hash!==block.hash)throw new Error('Registry block was reorganized.');
   return {token:registered.token,creator:registered.creator,blockHeight:block.height,blockHash:block.hash};
  },signal);
  if (resolved.state === 'resolved' && attempt?.launchBuy) {
    const buy = attempt.launchBuy;
    if (resolved.poolAddress !== buy.pool || resolved.tokenAddress !== buy.token)
      throw new Error('First purchase market changed.');
    const bought = verifyLaunchBuy(receipt, this.deployment.router, attempt.draft, buy);
    return { ...resolved, bought };
  }
  return resolved;
 }
 async launchPrice(pool: string, blockNumber: bigint) {
   return this.client.readContract({ address: pool as Address, abi: priceAbi, functionName: 'getPrice', blockNumber });
 }
 async verifyPurchasePool(pool:string,creator:string,signal?:AbortSignal) {
  await this.assertChain(signal);const block=await this.client.getBlock();if(block.number===null||!block.hash)throw new Error('Purchase registry block unavailable.');
  const entry=await this.client.readContract({address:this.deployment.poolRegistry as Address,abi:registryAbi,functionName:'getPoolMetadata',args:[address(pool) as Address],blockNumber:block.number});
  if(address(entry.creator)!==address(creator))throw new Error('Purchase pool does not belong to the reviewed creator.');address(entry.token);
  if((await this.client.getBlock({blockNumber:block.number})).hash!==block.hash)throw new Error('Purchase registry block was reorganized.');signal?.throwIfAborted();return entry;
 }
 async purchaseAllowance(creator:string) {return String(await this.client.readContract({address:this.deployment.usdl as Address,abi:erc20,functionName:'allowance',args:[address(creator) as Address,this.deployment.usdlSpender as Address]}));}
 async quotePurchase(pool:string,amountInRaw:string,slippageBps:number,expected:AccountScope,signal?:AbortSignal):Promise<FirstPurchaseQuote> {
  this.scope(expected);
  if(!Number.isInteger(slippageBps)||slippageBps<1||slippageBps>5000||raw(amountInRaw)===0n)throw new Error('Invalid purchase amount or slippage.');
  await this.purchaseDeployment(signal);
  const [block,chainId,info]=await Promise.all([this.client.getBlock({blockTag:'latest'}),this.client.getChainId(),this.trade.inspectPool(address(pool) as Address,signal)]);
  if(block.number===null||!block.hash)throw new Error('Purchase registry block unavailable.');if(chainId!==125)throw new Error('Switch to chain 125.');
  const context:TradeContext={chainId:125,manifestRevision:this.deployment.revision,pool:address(pool),token:address(this.deployment.usdl),router:address(this.deployment.router),sender:address(expected.creator),recipient:address(expected.creator),inputRaw:raw(amountInRaw),isBuy:true,opticalRevision:info.opticalRevision,opticalData:'0x'};
  const [entry,quoted]=await Promise.all([this.purchaseRegistryEntry(pool,expected.creator,block.number),this.trade.readQuote(context,signal)]);
  const minOut=minimumOutput(quoted.outputRaw,slippageBps);if(minOut<=0n)throw new Error('Quote has no safe minimum output.');
  const deadline=Date.now()+360000;
  const account=expected.creator as Address;
  const token=this.deployment.usdl as Address;
  const spender=this.deployment.usdlSpender as Address;
  const [allowance,balance,quoteBlock,registryBlock]=await Promise.all([
    this.trade.deployment.callerPayment ? undefined : this.purchaseAllowance(account),
    this.client.readContract({address:token,abi:erc20,functionName:'balanceOf',args:[account],blockNumber:block.number}),
    this.client.getBlock({blockNumber:quoted.blockHeight}),
    this.client.getBlock({blockNumber:block.number}),
  ]);
  if(balance<raw(amountInRaw))throw new Error('Not enough USDL.');
  if(registryBlock.hash!==block.hash)throw new Error('Purchase registry block was reorganized.');
  if(!quoteBlock.hash)throw new Error('Quote block is unavailable.');
  const needsApproval=allowance!==undefined&&raw(allowance)<raw(amountInRaw);
  const mode=needsApproval&&await batchMode(this.wallet,account);
  const atomic=mode==='atomic', sequential=mode==='sequential';
  if(needsApproval){
    await this.client.simulateContract({address:token,abi:erc20,functionName:'approve',
      args:[spender,atomic?raw(amountInRaw):maxUint256],account});
  }else{
    const simulation=await this.trade.simulate(context,quoted,minOut,BigInt(Math.floor(deadline/1000)),signal);
    if(!simulation.allowed||simulation.expiresAt<=Date.now())throw new Error('Purchase simulation expired.');
  }
  signal?.throwIfAborted();this.scope(expected);
  const order:FirstPurchaseQuote=Object.freeze({pool:address(pool),creator:address(expected.creator),amountInRaw,amountOutRaw:String(quoted.outputRaw),expiresAt:quoted.expiresAt,chainId:125,priceImpactBps:quoted.impactBps,blockHeight:String(quoted.blockHeight),blockHash:quoteBlock.hash,deploymentRevision:this.deployment.revision,opticalRevision:info.opticalRevision,slippageBps,minOutRaw:String(minOut),deadline,quoteId:quoted.quoteId,accountEpoch:expected.epoch,needsApproval,atomic,sequential,feeRaw:String(quoted.feeComponents[0]),decimals:info.decimals});
  this.prepared.set(order,address(entry.token));
  return order;
 }
 private readonly prepared=new WeakMap<FirstPurchaseQuote,string>();
 async sendPurchase(quote:FirstPurchaseQuote,expected:AccountScope,creation?:PurchaseCreationIdentity) {
  try {
    this.scope(expected);
    if(quote.deadline<Date.now()+125000||quote.expiresAt<=Date.now())throw new Error('Purchase quote protections changed.');
    const verifiedToken=this.prepared.get(quote);
    if(!verifiedToken||quote.accountEpoch!==expected.epoch||address(quote.creator)!==address(expected.creator)||
       (creation&&address(creation.token)!==verifiedToken))throw new Error('Purchase pool identity or review changed.');
  }catch(error){throw new KnownPurchaseNotSubmittedError(error instanceof Error?error.message:'Purchase was blocked before submission.',error);}
  this.prepared.delete(quote);
  const account=expected.creator as Address;
  const trade={to:this.deployment.router as Address,data:encodeFunctionData({abi:routerAbi,functionName:'buy',args:[quote.pool as Address,raw(quote.amountInRaw),raw(quote.minOutRaw),BigInt(Math.floor(quote.deadline/1000))]})};
  try{
    if(quote.needsApproval){
      const approval=approvalCall(this.deployment.usdl as Address,this.deployment.usdlSpender as Address,quote.atomic?raw(quote.amountInRaw):maxUint256);
      if(quote.atomic||quote.sequential){
        const tx=await sendAtomic(this.wallet,account,[approval,trade],undefined,quote.sequential);
        if(quote.atomic)this.trade.atomicCalls.set(tx,trade.data);
        return tx;
      }
      try {
        const tx=await sendOrder(this.wallet,account,approval);
        await this.approvalProof(tx,String(maxUint256),expected);
        this.scope(expected);
      }catch(error){throw new KnownPurchaseNotSubmittedError('USDL approval did not complete. No buy sent.',error);}
      if(quote.expiresAt<=Date.now()||quote.deadline<Date.now()+125000)
        throw new KnownPurchaseNotSubmittedError('Approval confirmed. Refresh the purchase price. No buy sent.',undefined);
    }
    return await sendOrder(this.wallet,account,trade);
   }catch(error){if(error instanceof BatchFailed)throw new KnownPurchaseNotSubmittedError(error.message,error);throw purchaseSubmissionError(error);}
 }
 async purchaseReceipt(txHash:string,quote:FirstPurchaseQuote) {
  const receipt=await this.client.waitForTransactionReceipt({...receiptTiming,hash:hash(txHash) as Hex,timeout:30000});
  const data=encodeFunctionData({abi:routerAbi,functionName:'buy',args:[quote.pool as Address,raw(quote.amountInRaw),raw(quote.minOutRaw),BigInt(Math.floor(quote.deadline/1000))]});
  const proof=await this.trade.readReceipt({intentId:quote.quoteId,chainId:125,from:quote.creator,txHash,submittedAt:0,action:'buy',actionFingerprint:transactionFingerprint(this.deployment.router,data)});
  if(!proof)throw new Error('Purchase receipt is unavailable.');return receipt;
 }
 async createdPools(creator:string,offset=0n) {
  await this.assertChain();const pools=await this.client.readContract({address:this.deployment.poolRegistry as Address,abi:registryAbi,functionName:'getPoolsByCreatorPage',args:[address(creator) as Address,offset,25n]});
  if(offset<0n)throw new Error('Invalid history cursor.');
  if(pools.length>25||new Set(pools.map(pool=>address(pool))).size!==pools.length)throw new Error('Invalid registry history page.');
  await Promise.all(pools.map(pool=>this.verifyPurchasePool(pool,creator)));return pools.map(pool=>address(pool));
 }
}
