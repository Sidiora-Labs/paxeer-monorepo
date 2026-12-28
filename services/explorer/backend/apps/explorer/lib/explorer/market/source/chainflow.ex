defmodule Explorer.Market.Source.Chainflow do
  @moduledoc """
  Fetches coin and token market data from the Chainflow price feed.
  """

  import Ecto.Query, only: [from: 2]

  alias Explorer.{Chain, Repo}
  alias Explorer.Chain.Address.CurrentTokenBalance
  alias Explorer.Chain.Hash.Address
  alias Explorer.Chain.Token, as: ChainToken
  alias Explorer.Market.{Source, Token}

  @behaviour Source

  @impl Source
  def native_coin_fetching_enabled?, do: present?(config(:coin_symbol))

  @impl Source
  def secondary_coin_fetching_enabled?, do: present?(config(:secondary_coin_symbol))

  @impl Source
  def tokens_fetching_enabled?, do: config(:tokens) not in [nil, []]

  @impl Source
  def native_coin_price_history_fetching_enabled?, do: native_coin_fetching_enabled?()

  @impl Source
  def secondary_coin_price_history_fetching_enabled?, do: secondary_coin_fetching_enabled?()

  @impl Source
  def market_cap_history_fetching_enabled?, do: native_coin_fetching_enabled?()

  @impl Source
  def tvl_history_fetching_enabled?, do: :ignore

  @impl Source
  def fetch_tvl_history(_previous_days), do: :ignore

  @impl Source
  def fetch_native_coin, do: fetch_coin(config(:coin_symbol), Chain.circulating_supply())

  @impl Source
  def fetch_secondary_coin, do: fetch_coin(config(:secondary_coin_symbol), nil)

  @impl Source
  def fetch_tokens(state, batch_size) when is_integer(batch_size) and batch_size > 0 do
    {batch, remaining} = Enum.split(state || config(:tokens) || [], batch_size)

    Enum.reduce_while(batch, {:ok, []}, fn pair, {:ok, tokens} ->
      with [address, symbol] when is_binary(symbol) <- pair,
           {:ok, hash} <- Address.cast(address),
           %ChainToken{} = token <- Repo.get(ChainToken, hash),
           {:ok, quote} <- fetch_coin(symbol, token_supply(token)) do
        # A native quote supplies a wrapper's unit price only. Its market-wide
        # volume and circulating supply belong to the underlying coin.
        native? = symbol == config(:coin_symbol)

        params = %{
          contract_address_hash: hash,
          type: token.type,
          fiat_value: quote.fiat_value,
          circulating_market_cap:
            if(native?, do: multiply(quote.fiat_value, token_supply(token)), else: quote.market_cap),
          volume_24h: unless(native?, do: quote.volume_24h)
        }

        {:cont, {:ok, [params | tokens]}}
      else
        {:error, _} = error -> {:halt, error}
        _ -> {:halt, {:error, "Invalid or unindexed Chainflow token"}}
      end
    end)
    |> case do
      {:ok, tokens} -> {:ok, if(remaining == [], do: nil, else: remaining), remaining == [], Enum.reverse(tokens)}
      error -> error
    end
  end

  @impl Source
  def fetch_native_coin_price_history(previous_days), do: fetch_history(previous_days, false)

  @impl Source
  def fetch_secondary_coin_price_history(previous_days), do: fetch_history(previous_days, true)

  @impl Source
  def fetch_market_cap_history(previous_days) do
    with {:ok, history} <- fetch_history(previous_days, false) do
      {:ok, Enum.map(history, &Map.take(&1, [:date, :market_cap]))}
    end
  end

  defp fetch_coin(symbol, supply) do
    with {:ok, %{"market_data" => market_data} = data} <- fetch_coin_data(symbol) do
      fiat_value = Source.to_decimal(get_in(market_data, ["current_price", "usd"]))
      feed_supply = Source.to_decimal(market_data["circulating_supply"])
      secondary_coin? = symbol == config(:secondary_coin_symbol)
      available_supply = if secondary_coin?, do: feed_supply || secondary_coin_supply(), else: feed_supply
      market_cap_supply = if secondary_coin?, do: available_supply, else: supply

      {:ok,
       %Token{
         Token.null()
         | name: data["name"],
           symbol: if(is_binary(data["symbol"]), do: String.upcase(data["symbol"])),
           image_url: Source.handle_image_url(get_in(data, ["image", "small"]) || get_in(data, ["image", "thumb"])),
           fiat_value: fiat_value,
           available_supply: available_supply,
           total_supply: Source.to_decimal(market_data["total_supply"]),
           market_cap:
             Source.to_decimal(get_in(market_data, ["market_cap", "usd"])) || multiply(fiat_value, market_cap_supply),
           volume_24h: Source.to_decimal(get_in(market_data, ["total_volume", "usd"])),
           last_updated: Source.maybe_get_date(market_data["last_updated"])
       }}
    end
  end

  defp fetch_coin_data(symbol) do
    with coin_id when is_binary(coin_id) and coin_id != "" <- coin_id_for_symbol(symbol),
         {:ok, %{"market_data" => market_data} = data} when is_map(market_data) <-
           Source.http_request(
             String.trim_trailing(config(:base_url), "/") <>
               "/api/v3/coins/" <> URI.encode(coin_id, &URI.char_unreserved?/1),
             headers()
           ),
         false <- Map.has_key?(data, "error") do
      {:ok, data}
    else
      {:error, _} = error -> error
      _ -> {:error, "Invalid Chainflow quote response or coin ID"}
    end
  end

  defp coin_id_for_symbol(symbol) do
    cond do
      symbol == config(:coin_symbol) -> config(:coin_id)
      symbol == config(:secondary_coin_symbol) -> config(:secondary_coin_id)
      true -> nil
    end
  end

  @doc "Fetches an OHLC history range using the configured market and authentication."
  def candles(feed, resolution, from, to) do
    symbol = config(if(feed == :native, do: :coin_symbol, else: :secondary_coin_symbol))
    request(symbol, "history", %{symbol: symbol, resolution: resolution, from: from, to: to})
  end

  defp fetch_history(previous_days, secondary_coin?) do
    symbol = config(if(secondary_coin?, do: :secondary_coin_symbol, else: :coin_symbol))
    now = DateTime.to_unix(DateTime.utc_now())
    query = %{symbol: symbol, resolution: "1D", from: now - previous_days * 86_400, to: now}

    with {:ok, response} <- request(symbol, "history", query) do
      case response do
        %{"s" => "no_data"} ->
          {:ok, []}

        %{"s" => "ok", "t" => times, "o" => opens, "c" => closes}
        when is_list(times) and is_list(opens) and is_list(closes) and
               length(times) == length(opens) and length(times) == length(closes) ->
          with {:ok, supply} <- history_supply(secondary_coin?) do
            history_records(times, opens, closes, secondary_coin?, supply)
          end

        _ ->
          {:error, "Invalid Chainflow candle response"}
      end
    end
  end

  defp history_records(times, opens, closes, secondary_coin?, supply) do
    Enum.zip([times, opens, closes])
    |> Enum.reduce_while({:ok, []}, fn {time, open, close}, {:ok, records} ->
      with true <- is_integer(time) and not is_nil(open) and not is_nil(close),
           {:ok, datetime} <- DateTime.from_unix(time) do
        record = %{
          date: DateTime.to_date(datetime),
          opening_price: Source.to_decimal(open),
          closing_price: Source.to_decimal(close),
          secondary_coin: secondary_coin?,
          market_cap: multiply(Source.to_decimal(close), supply)
        }

        {:cont, {:ok, [record | records]}}
      else
        _ -> {:halt, {:error, "Invalid Chainflow candle"}}
      end
    end)
    |> case do
      {:ok, records} -> {:ok, Enum.sort_by(records, & &1.date, Date)}
      error -> error
    end
  end

  defp history_supply(false) do
    with {:ok, %{"market_data" => market_data}} <- fetch_coin_data(config(:coin_symbol)) do
      {:ok, Source.to_decimal(market_data["circulating_supply"]) || Chain.circulating_supply()}
    end
  end

  defp history_supply(true) do
    with {:ok, quote} <- fetch_secondary_coin() do
      {:ok, quote.available_supply}
    end
  end

  defp secondary_coin_supply do
    symbol = config(:secondary_coin_symbol)

    case Enum.find(config(:tokens) || [], fn [_address, feed_symbol] -> feed_symbol == symbol end) do
      [address, _] ->
        with {:ok, hash} <- Address.cast(address),
             %ChainToken{} = token <- Repo.get(ChainToken, hash) do
          circulating_token_supply(token)
        else
          _ -> nil
        end

      nil ->
        nil
    end
  end

  defp circulating_token_supply(token) do
    case token_supply(token) do
      nil ->
        nil

      total_supply ->
        addresses = config(:secondary_coin_non_circulating_addresses) || []

        excluded_balance =
          if addresses == [] do
            Decimal.new(0)
          else
            Repo.one(
              from(balance in CurrentTokenBalance,
                where: balance.token_contract_address_hash == ^token.contract_address_hash,
                where: balance.address_hash in ^addresses,
                select: sum(balance.value)
              )
            ) || Decimal.new(0)
          end

        excluded_supply = token_supply(%{token | total_supply: excluded_balance})
        Decimal.max(Decimal.sub(total_supply, excluded_supply), Decimal.new(0))
    end
  end

  defp token_supply(%ChainToken{total_supply: supply, decimals: decimals})
       when not is_nil(supply) and not is_nil(decimals) do
    Decimal.div(supply, Decimal.new(Integer.pow(10, Decimal.to_integer(decimals))))
  end

  defp token_supply(_token), do: nil

  defp multiply(nil, _supply), do: nil
  defp multiply(_price, nil), do: nil
  defp multiply(price, supply), do: Decimal.mult(price, supply)

  defp request(symbol, route, query) do
    if present?(symbol) do
      market =
        if symbol == config(:coin_symbol) and present?(config(:market)),
          do: config(:market),
          else: String.downcase(symbol)

      url =
        String.trim_trailing(config(:base_url), "/") <>
          "/api/" <> URI.encode(market, &URI.char_unreserved?/1) <> "/" <> route

      Source.http_request(if(query == %{}, do: url, else: url <> "?" <> URI.encode_query(query)), headers())
    else
      {:error, "Chainflow symbol not specified"}
    end
  end

  defp headers do
    key = config(:api_key)
    if present?(key), do: [{"X-API-Key", key}], else: []
  end

  defp present?(value), do: is_binary(value) and value != ""
  defp config(key), do: Application.get_env(:explorer, __MODULE__, [])[key]
end
