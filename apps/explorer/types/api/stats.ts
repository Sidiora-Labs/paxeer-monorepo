export type HomeStats = {
  total_blocks: string;
  total_addresses: string;
  total_transactions: string | null;
  total_evm_transactions?: string | null;
  total_price_submissions?: string | null;
  average_block_time: number;
  coin_image?: string | null;
  coin_price: string | null;
  coin_price_change_percentage: number | null; // e.g -6.22
  total_gas_used: string;
  transactions_today: string | null;
  evm_transactions_today?: string | null;
  price_submissions_today?: string | null;
  gas_used_today: string | null;
  gas_prices: GasPrices | null;
  gas_price_updated_at: string | null;
  gas_prices_update_in: number;
  static_gas_price: string | null;
  market_cap: string | null;
  network_utilization_percentage: number;
  tvl: string | null;
  rootstock_locked_btc?: string | null;
  last_output_root_size?: string | null;
  secondary_coin_price?: string | null;
  secondary_coin_market_cap?: string | null;
  secondary_coin_price_change_percentage?: number | null;
  secondary_coin_image?: string | null;
  celo?: {
    epoch_number: number;
  };
};

export type GasPrices = {
  average: GasPriceInfo | null;
  fast: GasPriceInfo | null;
  slow: GasPriceInfo | null;
};

export interface GasPriceInfo {
  wei?: string | null;
  fiat_price: string | null;
  price: number | null;
  time: number | null;
  base_fee: number | null;
  priority_fee: number | null;
}
