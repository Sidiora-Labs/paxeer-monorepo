import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { afterEach, beforeEach, expect, test } from 'vitest';
import {
  fetchBalance,
  fetchBalanceFresh,
  fetchHoldings,
  fetchHoldingsFresh,
  fetchPortfolio,
  fetchPortfolioFresh,
  fetchPortfolioTransactions,
} from '@/lib/api';
import type { BalanceResponse, Portfolio, TokenHolding } from '@/lib/portfolio-types';
import { parseWalletReadRequest, walletReadResponseHeaders } from '@/lib/wallet-read-contract';
import { initBlockscout } from '../client';
import type { Address, AddressCounters, AddressResponse } from '../types/address';
import type { Token, TokenBalance, TokenTransfer } from '../types/token';
import type { Transaction } from '../types/transaction';
import {
  getWalletBalance,
  getWalletHoldings,
  getWalletPortfolio,
  getWalletTransactions,
} from './wallet';

const WALLET = '0x1111111111111111111111111111111111111111';
const SENDER = '0x2222222222222222222222222222222222222222';
const HASH = `0x${'ab'.repeat(32)}`;
const TIMESTAMP = '2026-01-01T00:00:00.000Z';
const counters: AddressCounters = {
  transactions_count: '1',
  token_transfers_count: '1',
  gas_usage_count: '21000',
  validations_count: '0',
};

function address(hash: string): Address {
  return {
    hash,
    is_contract: false,
    is_scam: false,
    is_verified: false,
    name: null,
    ens_domain_name: null,
    metadata: null,
    proxy_type: null,
    implementations: [],
    private_tags: [],
    public_tags: [],
    watchlist_names: [],
  };
}

function tokenBalance(
  value: string,
  decimals: string | null,
  rate: string | null,
  type: Token['type'] = 'ERC-20'
): TokenBalance {
  return {
    value,
    token_id: null,
    token_instance: null,
    token: {
      address_hash: `0x${'33'.repeat(20)}`,
      name: 'Whole Units',
      symbol: 'UNIT',
      decimals,
      type,
      holders_count: '1',
      exchange_rate: rate,
      volume_24h: null,
      total_supply: value,
      icon_url: null,
      circulating_market_cap: null,
    },
  };
}

const transferToken = tokenBalance('7', '0', '1').token;
if (!transferToken) throw new Error('Transfer fixture requires token metadata');
const transfer: TokenTransfer = {
  transaction_hash: HASH,
  from: address(SENDER),
  to: address(WALLET),
  total: { value: '7', decimals: '0' },
  token: transferToken,
  type: 'token_transfer',
  timestamp: TIMESTAMP,
  method: 'transfer',
  block_hash: `0x${'cd'.repeat(32)}`,
  block_number: 42,
  log_index: 3,
};
const transaction: Transaction = {
  hash: HASH,
  result: 'success',
  status: 'ok',
  block_number: 42,
  timestamp: TIMESTAMP,
  from: address(SENDER),
  to: address(WALLET),
  created_contract: null,
  confirmations: 1,
  confirmation_duration: [1],
  value: '1000000000000000000',
  fee: { type: 'actual', value: '21000' },
  gas_price: '1',
  type: 2,
  gas_used: '21000',
  gas_limit: '21000',
  max_fee_per_gas: null,
  max_priority_fee_per_gas: null,
  base_fee_per_gas: null,
  priority_fee: null,
  transaction_burnt_fee: null,
  nonce: 0,
  position: 0,
  revert_reason: null,
  raw_input: '0x',
  decoded_input: null,
  token_transfers: [transfer],
  token_transfers_overflow: false,
  actions: null,
  exchange_rate: '1',
  historic_exchange_rate: '1',
  method: 'transfer',
  transaction_types: ['token_transfer'],
  transaction_tag: null,
  has_error_in_internal_transactions: false,
  authorization_list: null,
};

let server: Server;
let native: AddressResponse;
let tokens: TokenBalance[];
let transfers: TokenTransfer[];
let requests: string[];

beforeEach(async () => {
  native = {
    ...address(WALLET),
    coin_balance: '1000000000000000000',
    exchange_rate: '2',
    block_number_balance_updated_at: 42,
    creation_transaction_hash: null,
    creator_address_hash: null,
    creation_status: null,
    token: null,
    has_validated_blocks: false,
    has_logs: false,
    has_tokens: true,
    has_token_transfers: true,
    has_beacon_chain_withdrawals: false,
    watchlist_address_id: null,
  };
  tokens = [];
  transfers = [transfer];
  requests = [];
  server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const read = parseWalletReadRequest(url);
    for (const [key, value] of Object.entries(walletReadResponseHeaders(read)))
      response.setHeader(key, value);
    requests.push(url.pathname + url.search);
    response.setHeader('content-type', 'application/json');
    const base = `/api/v2/addresses/${WALLET}`;
    switch (url.pathname) {
      case base:
        response.end(JSON.stringify(native));
        break;
      case `${base}/token-balances`:
        response.end(JSON.stringify(tokens));
        break;
      case `${base}/counters`:
        response.end(JSON.stringify(counters));
        break;
      case `${base}/transactions`:
        response.end(
          JSON.stringify({
            items: [{ ...transaction, token_transfers: transfers }],
            next_page_params: null,
          })
        );
        break;
      case `${base}/token-transfers`:
        response.end(JSON.stringify({ items: transfers, next_page_params: null }));
        break;
      default:
        response.statusCode = 404;
        response.end(JSON.stringify({ message: 'Unknown explorer route' }));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const bound = server.address();
  if (!bound || typeof bound === 'string') throw new Error('HTTP fixture did not bind');
  initBlockscout({ baseUrl: `http://127.0.0.1:${bound.port}` });
});

afterEach(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
  });
});

async function holdings_leave_out_rows_of_a_collectible_type() {
  tokens = [
    tokenBalance('2500000', '6', '3'),
    tokenBalance('1', null, null, 'ERC-721'),
    tokenBalance('7', '0', '1'),
    tokenBalance('4', '0', '100', 'ERC-1155'),
    tokenBalance('1000000000000000000', '18', '2'),
    tokenBalance('3', '0', '5', null),
  ];
  const portfolio = await getWalletPortfolio(WALLET);
  const holdings = await getWalletHoldings(WALLET);
  const summary = await getWalletBalance(WALLET);
  expect(holdings).toEqual(portfolio.token_holdings);
  expect(holdings).toHaveLength(3);
  expect(
    holdings.map((holding) => ({
      type: holding.token_type,
      decimals: holding.decimals,
      decimals_known: holding.decimals_known,
      balance: holding.balance,
      value_usd: holding.value_usd,
    }))
  ).toEqual([
    { type: 'ERC-20', decimals: 6, decimals_known: true, balance: '2.5', value_usd: '7.50' },
    { type: 'ERC-20', decimals: 0, decimals_known: true, balance: '7', value_usd: '7.00' },
    { type: 'ERC-20', decimals: 18, decimals_known: true, balance: '1', value_usd: '2.00' },
  ]);
  for (const result of [portfolio, summary]) {
    expect(result.token_count).toBe(3);
    expect(result.collectible_count).toBe(3);
  }
  expect(requests).toContain(`/api/v2/addresses/${WALLET}/token-balances?chain_id=125`);
}

async function valuation_counts_fungible_rows_only() {
  tokens = [
    tokenBalance('10', '0', '3'),
    tokenBalance('1', null, null, 'ERC-721'),
    tokenBalance('4', '0', '100', 'ERC-1155'),
  ];
  const portfolio = await getWalletPortfolio(WALLET);
  const summary = await getWalletBalance(WALLET);
  for (const result of [portfolio, summary]) {
    expect(result.valuation).toEqual({
      status: 'partial',
      spot_status: 'complete',
      priced_assets: 2,
      total_assets: 2,
      priced_value_usd: '32.00',
      spot_value_usd: '32.00',
      perps_status: 'unavailable',
      freshness: {
        fetched_at: result.computed_at,
        price_status: 'unknown',
        prices_updated_at: null,
        native_balance_block: 42,
      },
    });
    expect(result.collectible_count).toBe(2);
    expect(result.token_count).toBe(1);
  }
  expect(summary.token_balance_usd).toBe('30.00');
  expect(summary.total_balance_usd).toBeNull();
  expect(summary.perps_value_usd).toBeNull();
  expect(portfolio.total_value_usd).toBeNull();
}

async function holding_without_decimals_is_flagged_and_not_scaled_by_18() {
  tokens = [tokenBalance('9007199254740993123456789', null, '3')];
  const portfolio = await getWalletPortfolio(WALLET);
  const holdings = await getWalletHoldings(WALLET);
  const summary = await getWalletBalance(WALLET);
  expect(holdings).toEqual(portfolio.token_holdings);
  expect(holdings[0]).toMatchObject({
    decimals: 0,
    decimals_known: false,
    balance_raw: '9007199254740993123456789',
    balance: '9007199254740993123456789',
    price_usd: '3',
    value_usd: null,
  });
  for (const result of [portfolio, summary]) {
    expect(result.token_count).toBe(1);
    expect(result.collectible_count).toBe(0);
    expect(result.valuation).toMatchObject({
      status: 'partial',
      spot_status: 'partial',
      priced_assets: 1,
      total_assets: 2,
      priced_value_usd: '2.00',
      spot_value_usd: null,
      perps_status: 'unavailable',
    });
  }
  expect(summary.token_balance_usd).toBeNull();
  expect(summary.total_balance_usd).toBeNull();
  expect(portfolio.total_value_usd).toBeNull();
}

async function transfer_without_decimals_carries_the_flag() {
  transfers = [
    {
      ...transfer,
      token: { ...transfer.token, decimals: null },
      total: { value: '9007199254740993123456789', decimals: null },
    },
    transfer,
    {
      ...transfer,
      token: { ...transfer.token, decimals: '6' },
      total: { value: '1250000', decimals: '6' },
    },
  ];
  const result = await getWalletTransactions(WALLET);
  expect(result.transactions[0].token_transfers).toEqual(result.token_transfers);
  expect(
    result.token_transfers.map((item) => ({
      decimals: item.token_decimals,
      decimals_known: item.decimals_known,
      amount: item.amount,
      amount_raw: item.amount_raw,
    }))
  ).toEqual([
    {
      decimals: 0,
      decimals_known: false,
      amount: '9007199254740993123456789',
      amount_raw: '9007199254740993123456789',
    },
    { decimals: 0, decimals_known: true, amount: '7', amount_raw: '7' },
    { decimals: 6, decimals_known: true, amount: '1.25', amount_raw: '1250000' },
  ]);
}

async function valuation_and_flags_reach_the_caller_of_the_api_module() {
  tokens = [tokenBalance('42', null, '3'), tokenBalance('1', null, null, 'ERC-721')];
  const portfolios: Portfolio[] = [await fetchPortfolio(WALLET), await fetchPortfolioFresh(WALLET)];
  const balances: BalanceResponse[] = [await fetchBalance(WALLET), await fetchBalanceFresh(WALLET)];
  const holdings: TokenHolding[][] = [
    await fetchHoldings(WALLET),
    await fetchHoldingsFresh(WALLET),
  ];
  for (const result of [...portfolios, ...balances]) {
    expect(result.collectible_count).toBe(1);
    expect(result.token_count).toBe(1);
    expect(result.valuation).toMatchObject({
      spot_status: 'partial',
      priced_assets: 1,
      total_assets: 2,
      priced_value_usd: '2.00',
      spot_value_usd: null,
    });
    expect(result.valuation.freshness.fetched_at).toBe(result.computed_at);
  }
  for (const rows of [...holdings, ...portfolios.map((portfolio) => portfolio.token_holdings)]) {
    expect(rows).toHaveLength(1);
    expect(rows[0].decimals_known).toBe(false);
    expect(rows[0].decimals).toBe(0);
    expect(rows[0].balance).toBe('42');
    expect(rows[0].value_usd).toBeNull();
  }
  transfers = [{ ...transfer, token: { ...transfer.token, decimals: null } }];
  const history = await fetchPortfolioTransactions(WALLET);
  expect(history.token_transfers[0].decimals_known).toBe(false);
  expect(history.token_transfers[0].amount).toBe('7');
  for (const path of ['', '/token-balances']) {
    expect(requests).toContain(`/api/v2/addresses/${WALLET}${path}?chain_id=125&fresh=true`);
  }
}

test(
  holdings_leave_out_rows_of_a_collectible_type.name,
  holdings_leave_out_rows_of_a_collectible_type
);
test(valuation_counts_fungible_rows_only.name, valuation_counts_fungible_rows_only);
test(
  holding_without_decimals_is_flagged_and_not_scaled_by_18.name,
  holding_without_decimals_is_flagged_and_not_scaled_by_18
);
test(transfer_without_decimals_carries_the_flag.name, transfer_without_decimals_carries_the_flag);
test(
  valuation_and_flags_reach_the_caller_of_the_api_module.name,
  valuation_and_flags_reach_the_caller_of_the_api_module
);
