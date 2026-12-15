GRANT SELECT (contract_address_hash, fiat_value, circulating_market_cap, volume_24h, icon_url, name, symbol),
      UPDATE (fiat_value, circulating_market_cap, volume_24h, icon_url, name, symbol)
ON public.tokens TO :"role";
