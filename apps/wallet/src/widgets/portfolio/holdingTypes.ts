/** The fields of a portfolio holding that the Wallet tab and the manage sheet read. */
export interface PortfolioHolding {
  contract_address?: string;
  symbol?: string | null;
  name?: string | null;
  balance_raw?: string | null;
  decimals?: number | null;
  decimals_known?: boolean;
  value_usd?: string | number | null;
  price_usd?: string | number | null;
  price_usd_24h?: string | number | null;
  icon_url?: string | null;
}

export const DEFAULT_TOKEN_ICON = '/wallet/default_icon.webp';
