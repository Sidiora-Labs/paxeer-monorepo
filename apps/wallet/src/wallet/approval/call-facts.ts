import { ethers } from 'ethers';
import type { WalletTokenHolding } from '@/lib/data';
import {
  CONTRACTS,
  TOKENS,
  NATIVE_TOKEN,
  ERC20_ABI,
  PECOR_ABI,
  SIDIORA_ROUTER_ABI,
  PECOR_ROUTER_ABI,
} from '@/lib/swap/sdk';
import { getSwapNetwork } from '@/lib/swap/network';
import {
  controllerAbi,
  resolverAbi,
  reverseRegistrarAbi,
  erc721Abi,
  readPnsContracts,
  PnsNotConfiguredError,
  PNS_CHAIN_ID,
  PNS_TLD,
} from '@/lib/pns';
import type { ApprovalFacts } from './request';

type TransactionFacts = Pick<
  Extract<ApprovalFacts, { kind: 'transaction' }>,
  'to' | 'data' | 'value' | 'chainId'
>;
type WalletToken = Pick<
  WalletTokenHolding,
  'symbol' | 'decimals' | 'decimals_known' | 'token_type'
>;
type CallRow = { label: string; value: string };
type CallFacts = {
  kind: 'approval' | 'swap' | 'name' | 'token-transfer' | 'undecoded';
  request?: string;
  rows: CallRow[];
};
type Decoder = {
  iface: ethers.Interface;
  functions: readonly string[];
  contract?: string;
};

const tokenInterface = new ethers.Interface(ERC20_ABI);
const nftInterface = new ethers.Interface(erc721Abi);
const swapDecoders: Record<string, Decoder> = {
  PECOR: {
    iface: new ethers.Interface(PECOR_ABI),
    functions: ['swapExactInNative', 'swapExactInToNative', 'swapExactIn'],
  },
  Router: {
    iface: new ethers.Interface(SIDIORA_ROUTER_ABI),
    functions: ['buy', 'sell', 'swapTokenForToken'],
  },
  PECORRouter: {
    iface: new ethers.Interface(PECOR_ROUTER_ABI),
    functions: ['swapMultiHop'],
  },
};
const controllerDecoder: Decoder = {
  iface: new ethers.Interface(controllerAbi),
  functions: ['commit', 'register', 'renew'],
};
const resolverDecoder: Decoder = {
  iface: new ethers.Interface(resolverAbi),
  functions: ['setContenthash'],
};
const reverseDecoder: Decoder = {
  iface: new ethers.Interface(reverseRegistrarAbi),
  functions: ['setName'],
};

function swapContract(address: string): string | undefined {
  return Object.keys(swapDecoders).find(
    (name) => CONTRACTS[name as keyof typeof CONTRACTS].toLowerCase() === address.toLowerCase()
  );
}

function onSwapChain(chainId: number): boolean {
  try {
    return getSwapNetwork().chainId === chainId;
  } catch {
    return false;
  }
}

function decoderFor(facts: TransactionFacts, token?: WalletToken): Decoder | undefined {
  if (!facts.to) return;
  const contract = onSwapChain(facts.chainId) ? swapContract(facts.to) : undefined;
  if (contract && matches(swapDecoders[contract], facts.data))
    return { ...swapDecoders[contract], contract };
  if (facts.chainId === PNS_CHAIN_ID) {
    try {
      const contracts = readPnsContracts();
      const nameDecoder =
        facts.to.toLowerCase() === contracts.controller
          ? controllerDecoder
          : facts.to.toLowerCase() === contracts.publicResolver
            ? resolverDecoder
            : facts.to.toLowerCase() === contracts.reverseRegistrar
              ? reverseDecoder
              : undefined;
      if (nameDecoder && matches(nameDecoder, facts.data)) return nameDecoder;
    } catch (error) {
      if (!(error instanceof PnsNotConfiguredError)) throw error;
    }
  }
  const approvalDecoder = { iface: tokenInterface, functions: ['approve'] };
  if (matches(approvalDecoder, facts.data)) return approvalDecoder;
  const transferDecoder = { iface: nftInterface, functions: ['transferFrom'] };
  if (token?.token_type !== 'ERC-20' && matches(transferDecoder, facts.data))
    return transferDecoder;
}

function matches(decoder: Decoder, data: string): boolean {
  return decoder.functions.some(
    (name) =>
      decoder.iface.getFunction(name)!.selector.toLowerCase() === data.slice(0, 10).toLowerCase()
  );
}

function tokenName(address: string): string {
  const token = Object.values(TOKENS).find(
    (entry) => entry.address.toLowerCase() === address.toLowerCase()
  );
  if (address.toLowerCase() === NATIVE_TOKEN.address) return NATIVE_TOKEN.symbol;
  return token ? `${token.symbol} (${address})` : address;
}

function swapAmount(address: string, amount: bigint): string {
  const token =
    address.toLowerCase() === NATIVE_TOKEN.address
      ? NATIVE_TOKEN
      : Object.values(TOKENS).find(
          (entry) => entry.address.toLowerCase() === address.toLowerCase()
        );
  return token
    ? `${ethers.formatUnits(amount, token.decimals)} ${tokenName(address)}`
    : `${amount} raw units (${address})`;
}

function deadlineText(seconds: bigint): string {
  const date = new Date(Number(seconds) * 1000);
  return Number.isNaN(date.getTime())
    ? `${seconds} seconds since Unix epoch (outside date range)`
    : date.toISOString();
}

function swapRows(call: ethers.TransactionDescription, contract: string, value: bigint): CallRow[] {
  const args = call.args;
  let paid: string;
  let received: string;
  let deadline: bigint;
  const details: CallRow[] = [];
  switch (call.name) {
    case 'swapExactInNative':
      paid = swapAmount(NATIVE_TOKEN.address, value);
      received = swapAmount(args.tokenOut, args.amountOutMin);
      deadline = args.deadline;
      break;
    case 'swapExactInToNative':
      paid = swapAmount(args.tokenIn, args.amountIn);
      received = swapAmount(NATIVE_TOKEN.address, args.amountOutMin);
      deadline = args.deadline;
      break;
    case 'swapExactIn':
      paid = swapAmount(args.tokenIn, args.amountIn);
      received = swapAmount(args.tokenOut, args.amountOutMin);
      deadline = args.deadline;
      break;
    case 'buy':
    case 'sell': {
      const buying = call.name === 'buy';
      paid = buying
        ? swapAmount(TOKENS.USDL.address, args.usdlAmountIn)
        : `${args.tokenAmountIn} raw units (pool token; address not in call data)`;
      received = buying
        ? `${args.minTokensOut} raw units (pool token; address not in call data)`
        : swapAmount(TOKENS.USDL.address, args.minUsdlOut);
      deadline = args.deadline;
      details.push({ label: 'Pool', value: args.pool });
      break;
    }
    case 'swapTokenForToken':
      paid = swapAmount(args.tokenIn, args.amountIn);
      received = swapAmount(args.tokenOut, args.minAmountOut);
      deadline = args.deadline;
      details.push(
        {
          label: 'Swap leg 1',
          value: `${tokenName(args.tokenIn)} → ${tokenName(TOKENS.USDL.address)}`,
        },
        {
          label: 'Swap leg 2',
          value: `${tokenName(TOKENS.USDL.address)} → ${tokenName(args.tokenOut)}`,
        }
      );
      break;
    case 'swapMultiHop': {
      const hops = args.hops as ethers.Result;
      if (hops.length === 0) throw new TypeError('Swap has no legs');
      paid = swapAmount(hops[0].tokenIn, args.amountIn);
      received = swapAmount(hops[hops.length - 1].tokenOut, args.amountOutMin);
      deadline = args.deadline;
      hops.forEach((hop, index) => {
        details.push({
          label: `Swap leg ${index + 1}`,
          value: `${tokenName(hop.tokenIn)} → ${tokenName(hop.tokenOut)} · Adapter ${hop.adapterId} · Minimum received ${swapAmount(hop.tokenOut, hop.minAmountOut)}`,
        });
      });
      break;
    }
    default:
      throw new TypeError('Unsupported swap function');
  }
  return [
    {
      label: 'Swap contract',
      value: `${contract} (${CONTRACTS[contract as keyof typeof CONTRACTS]})`,
    },
    { label: 'Paid', value: paid },
    { label: 'Minimum received', value: received },
    { label: 'Deadline', value: deadlineText(deadline) },
    ...details,
  ];
}

export function callFacts(facts: TransactionFacts, token?: WalletToken): CallFacts | undefined {
  const decoder = decoderFor(facts, token);
  if (!decoder) return;
  try {
    const call = decoder.iface.parseTransaction({ data: facts.data });
    if (!call) throw new TypeError('Call data does not decode');
    if (decoder.contract) {
      return { kind: 'swap', request: 'Swap', rows: swapRows(call, decoder.contract, facts.value) };
    }
    const args = call.args;
    if (call.name === 'approve') {
      const spender = onSwapChain(facts.chainId) ? swapContract(args.spender) : undefined;
      const amount = args.amount as bigint;
      const known =
        token &&
        token.decimals_known &&
        token.symbol &&
        typeof token.decimals === 'number' &&
        Number.isInteger(token.decimals) &&
        token.decimals >= 0 &&
        token.decimals <= 36;
      return {
        kind: 'approval',
        request: 'Token approval',
        rows: [
          { label: 'Token contract', value: facts.to! },
          { label: 'Spender', value: spender ? `${spender} (${args.spender})` : args.spender },
          {
            label: 'Token amount',
            value:
              amount === ethers.MaxUint256
                ? 'Unlimited'
                : known
                  ? `${ethers.formatUnits(amount, token.decimals!)} ${token.symbol}`
                  : `${amount} raw units`,
          },
        ],
      };
    }
    if (call.name === 'transferFrom') {
      return {
        kind: 'token-transfer',
        request: 'Token transfer',
        rows: [
          { label: 'Sender', value: args.from },
          { label: 'Recipient', value: args.to },
          { label: 'Token number', value: args.tokenId.toString() },
          { label: 'Token contract', value: facts.to! },
        ],
      };
    }
    switch (call.name) {
      case 'commit':
        return {
          kind: 'name',
          request: 'Name commitment',
          rows: [{ label: 'Commitment', value: args.commitment }],
        };
      case 'register':
      case 'renew': {
        const registration = call.name === 'register' ? args.registration : args;
        return {
          kind: 'name',
          request: call.name === 'register' ? 'Name registration' : 'Name renewal',
          rows: [
            { label: 'Name', value: JSON.stringify(`${registration.label}.${PNS_TLD}`) },
            { label: 'Duration', value: `${registration.duration} seconds` },
            { label: 'Value in PAX', value: `${ethers.formatEther(facts.value)} PAX` },
            ...(call.name === 'register'
              ? [{ label: 'Owner', value: registration.owner as string }]
              : []),
          ],
        };
      }
      case 'setContenthash':
        return {
          kind: 'name',
          request: 'Name website',
          rows: [
            { label: 'Node', value: args.node },
            { label: 'Content hash', value: args.hash },
          ],
        };
      case 'setName':
        return {
          kind: 'name',
          request: 'Primary name',
          rows: [{ label: 'Name', value: JSON.stringify(args.name) }],
        };
    }
  } catch {
    return {
      kind: 'undecoded',
      rows: [{ label: 'Decoding', value: 'Call data could not be decoded' }],
    };
  }
}
