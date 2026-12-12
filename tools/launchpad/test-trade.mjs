// Node 22, with viem installed in apps/launchpad/web (pnpm install in apps/launchpad).
// node tools/launchpad/test-trade.mjs buy|sell <coin> <amount> [--slippage 1] [--rpc URL]
//   [--dry [--as <address>]] [--allow-large]
// Supply LP_TEST_KEY via the environment unless using --dry --as. Without --dry
// this spends real USDL (buy) or coins (sell, accepts all). A short allowance
// grants unlimited approval. Slippage is percent. JSON amounts are base units.
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';

const web = createRequire(new URL('../../apps/launchpad/web/package.json', import.meta.url));
const {
  concatHex, createPublicClient, createWalletClient, defineChain, encodeFunctionData, erc20Abi, getAddress, http,
  numberToHex, size,
  isAddress, isAddressEqual, maxUint256, padHex, parseAbi, parseEventLogs, parseUnits, zeroAddress,
} = web('viem');
const { privateKeyToAccount } = web('viem/accounts');

// apps/launchpad/web/src/core/network/deployment.ts and deploy/launchpad/railway/variables.json
const chain = defineChain({
  id: 125, name: 'Paxeer', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 },
  rpcUrls: { default: { http: ['https://api5.mainnet-beta.paxeer.network'] } },
});
const registry = '0x1dC357d2B7B850332a91F06A9E66634F46fC4Ba7';
const quoter = '0x793006f4F321b8863F26DBD75b11bAa01DA181dc';
const router = '0x78FB06f525cD964388f2305A489035263E31C6e4';
const usdl = '0x85fcd13735f4309833a503ee804ea32395851479';
const launchpad = '0x0000000000000000000000000000000000001017';
const abi = parseAbi([
  'function getPoolByToken(address token) view returns(address)',
  'function isRegisteredPool(address pool) view returns(bool)',
  'function tokenAddress() view returns(address)',
  'function quoteExactInput(address pool,uint256 amountIn,bool isBuy) view returns((uint256 amountOut,uint256 feeAmount,uint256 priceImpactBps))',
  'function buy(address pool,uint256 amountIn,uint256 minimum,uint256 deadline) returns(uint256)',
  'function sell(address pool,uint256 amountIn,uint256 minimum,uint256 deadline) returns(uint256)',
  'event Swap(bytes32 indexed poolId,address indexed sender,bool isBuy,uint256 amountIn,uint256 amountOut,uint256 fee,uint256 price,uint256 timestamp,uint256 blockNumber)',
]);

const start = Date.now();
let stage = 'arguments';
function log(step, fields, ms = Date.now()) {
  console.log(JSON.stringify({ step, ms, elapsedMs: ms - start, ...fields },
    (_, value) => typeof value === 'bigint' ? String(value) : value));
}

class Refusal extends Error {}
function check(ok, message) {
  if (!ok) throw new Refusal(message);
}

function units(value, decimals) {
  check(/^\d+(\.\d+)?$/.test(value) && (value.split('.')[1]?.length ?? 0) <= decimals,
    'Invalid decimal or excess precision');
  const raw = parseUnits(value, decimals);
  check(raw > 0n && raw <= maxUint256, 'Amount must be positive and fit uint256');
  return raw;
}

function signer() {
  const key = process.env.LP_TEST_KEY;
  check(/^(0x)?[a-fA-F0-9]{64}$/.test(key), 'Missing or invalid LP_TEST_KEY');
  try {
    return privateKeyToAccount(key.startsWith('0x') ? key : '0x' + key);
  } catch {
    throw new Refusal('Invalid LP_TEST_KEY');
  }
}

// Separate eth_calls discard approval. For a dry pair only, give the owner
// temporary code in eth_call so both contracts see the same msg.sender.
// Copy each encoded call from calldata to memory, CALL with zero value,
// and return its 32-byte result and success flag in separate words.
function pairSimulation(owner, approval, order) {
  const data = [approval, order].map(call => encodeFunctionData(call));
  const push = n => concatHex(['0x60', numberToHex(n, { size: 1 })]);
  function invoke(target, offset, length, out) {
    return concatHex([
      push(length), push(offset), push(128), '0x37', // CALLDATACOPY
      push(32), push(out), push(length), push(128), push(0),
      '0x73', target, '0x5af1', // PUSH20 target, GAS, CALL
      push(out + 32), '0x52', // MSTORE success
    ]);
  }
  const code = concatHex([
    invoke(approval.address, 0, size(data[0]), 0),
    invoke(order.address, size(data[0]), size(data[1]), 64),
    '0x60806000f3', // RETURN 128 bytes
  ]);
  return { account: owner, to: owner, data: concatHex(data), stateOverride: [{ address: owner, code }] };
}

async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    dry: { type: 'boolean' }, as: { type: 'string' }, rpc: { type: 'string' },
    'allow-large': { type: 'boolean' }, slippage: { type: 'string', default: '1' },
  } });
  const [side, address, amount] = positionals;
  const buy = side === 'buy';
  check(positionals.length === 3 && (buy || side === 'sell') && isAddress(address),
    'Expected buy|sell <coin address> <amount>');
  const coin = getAddress(address);
  check(values.as === undefined || (values.dry && isAddress(values.as)), '--as requires --dry and an address');
  const bps = units(values.slippage, 2);
  check(bps <= 5000n, 'Slippage must be 0.01 to 50 percent');
  const spend = buy ? units(amount, 6) : undefined;
  check(!buy || spend <= 50000000n || values['allow-large'], 'Buy above 50 USDL requires --allow-large');
  const account = values.as ? undefined : signer();
  const owner = account?.address ?? getAddress(values.as);
  const rpc = values.rpc ?? chain.rpcUrls.default.http[0];
  check(/^https?:\/\//.test(rpc), 'Expected HTTP(S) RPC URL');
  const transport = http(rpc, { retryCount: 0 });
  const client = createPublicClient({ chain, transport, cacheTime: 0, pollingInterval: 200 });
  const wallet = values.dry ? undefined : createWalletClient({ chain, transport, account });
  const token = buy ? usdl : coin;
  const read = (address, functionName, args = []) => client.readContract({ address, abi, functionName, args });
  const erc = (address, functionName, args = [], blockNumber) =>
    client.readContract({ address, abi: erc20Abi, functionName, args, blockNumber });
  const balance = (asset, block) => erc(asset, 'balanceOf', [owner], block);
  const allowance = block => erc(token, 'allowance', [owner, launchpad], block);

  stage = 'chain';
  check(await client.getChainId() === chain.id, 'Wrong chain, expected 125');
  stage = 'pool';
  const pool = await read(registry, 'getPoolByToken', [coin]);
  check(pool !== zeroAddress, 'Coin has no pool');
  stage = 'pool_and_balances';
  const [registered, listed, decimals, usdDecimals, available, approved] = await Promise.all([
    read(registry, 'isRegisteredPool', [pool]), read(pool, 'tokenAddress'),
    erc(coin, 'decimals'), erc(usdl, 'decimals'), balance(token), allowance(),
  ]);
  check(registered && isAddressEqual(listed, coin), 'Unregistered or mismatched pool');
  check(usdDecimals === 6 && decimals <= 77, 'Unexpected asset decimals');
  log('pool', { owner, coin, pool, decimals, usdl, usdDecimals, spender: launchpad, side, dry: !!values.dry });

  stage = 'balances';
  const input = spend ?? (amount === 'all' ? available : units(amount, decimals));
  log('input', { token, amountIn: input, balance: available, allowance: approved });
  check(input > 0n, 'No balance to sell');
  stage = 'quote';
  const before = Date.now();
  const quote = await client.readContract({ address: quoter, abi, functionName: 'quoteExactInput',
    account: owner, args: [pool, input, buy] });
  const minimum = quote.amountOut * (10000n - bps) / 10000n;
  log('quote', { ...quote, minimum, durationMs: Date.now() - before });
  stage = 'limits';
  check(input <= available, 'Insufficient balance');
  check(minimum > 0n, 'Zero minimum output');
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 360);

  function describe(kind, call) {
    log(kind + '_call', { to: call.address, function: call.functionName, args: call.args, value: 0n });
  }

  async function execute(kind, call) {
    stage = kind + '_simulation';
    if (!wallet) describe(kind, call);
    const { result } = await client.simulateContract({ ...call, account: owner });
    check(kind === 'approval' ? result === true : result >= minimum, 'Unexpected simulation result');
    if (!wallet) {
      log(kind + '_simulated', { result });
      return;
    }
    stage = kind + '_send';
    check(await client.getChainId() === chain.id, 'Wrong chain, expected 125');
    check(deadline >= BigInt(Math.floor(Date.now() / 1000) + 125), 'Refresh the order price');
    const hash = await wallet.writeContract(call);
    log(kind + '_sent', { hash });
    stage = kind + '_receipt';
    const receipt = await client.waitForTransactionReceipt({ hash, pollingInterval: 200, checkReplacement: false });
    const received = Date.now();
    const { blockNumber, status, gasUsed, blockHash } = receipt;
    check(receipt.transactionHash === hash, 'Receipt hash mismatch');
    const blockTimestamp = kind === 'order' ? (await client.getBlock({ blockHash })).timestamp : undefined;
    log(kind === 'approval' ? 'approval_mined' : 'receipt',
      { hash, blockNumber, blockTimestamp, status, gasUsed }, received);
    check(status === 'success', 'Transaction reverted');
    return receipt;
  }

  const order = { address: router, abi, functionName: side, args: [pool, input, minimum, deadline] };
  if (approved < input) {
    const approve = { address: token, abi: erc20Abi, functionName: 'approve', args: [launchpad, maxUint256] };
    check(isAddressEqual(approve.args[0], launchpad), 'Unsafe spender');
    if (!wallet) {
      stage = 'paired_simulation';
      describe('approval', approve);
      describe('order', order);
      const { data } = await client.call(pairSimulation(owner, approve, order));
      check(data?.length === 258, 'RPC must support eth_call code overrides');
      const [ok, approvalSuccess, result, orderSuccess] = data.slice(2).match(/.{64}/g).map(word => BigInt('0x' + word));
      check(approvalSuccess === 1n && ok === 1n, 'Approval simulation failed');
      log('approval_simulated', { result: true });
      check(orderSuccess === 1n && result >= minimum, 'Order simulation failed');
      log('order_simulated', { result });
      return;
    }
    const approval = await execute('approval', approve);
    stage = 'verify_approval';
    check(await allowance(approval.blockNumber) === maxUint256, 'Approval was not confirmed');
  }
  const receipt = await execute('order', order);
  if (!receipt) return;

  stage = 'swap';
  const swaps = parseEventLogs({ abi, eventName: 'Swap', logs: receipt.logs.filter(log =>
    isAddressEqual(log.address, launchpad) && !log.removed && log.transactionHash === receipt.transactionHash &&
    log.blockHash === receipt.blockHash && log.blockNumber === receipt.blockNumber) });
  check(swaps.length === 1, 'Expected one launchpad Swap in receipt');
  const fill = swaps[0].args;
  check(fill.poolId === padHex(pool.toLowerCase()) && isAddressEqual(fill.sender, owner) &&
    fill.isBuy === buy && fill.amountIn === input && fill.amountOut >= minimum &&
    fill.blockNumber === receipt.blockNumber, 'Swap conflicts with order');
  log('swap', { amountIn: fill.amountIn, amountOut: fill.amountOut, fee: fill.fee });
  stage = 'balances_after';
  const [usdBalance, coinBalance] = await Promise.all([
    balance(usdl, receipt.blockNumber), balance(coin, receipt.blockNumber),
  ]);
  log('balances', { usdl: usdBalance, coin: coinBalance, blockNumber: receipt.blockNumber });
}

main().catch(error => {
  // RPC errors can contain entire requests. Only emit our own messages.
  log('error', { stage, message: error instanceof Refusal ? error.message :
    stage === 'arguments' ? 'Invalid arguments' : 'RPC or contract call failed' });
  process.exitCode = 1;
});
