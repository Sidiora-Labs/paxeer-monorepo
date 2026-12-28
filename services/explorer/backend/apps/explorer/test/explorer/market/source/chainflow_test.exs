defmodule Explorer.Market.Source.ChainflowTest do
  use Explorer.DataCase

  alias Explorer.Chain
  alias Explorer.Chain.Token, as: ChainToken
  alias Explorer.Market.Fetcher.Token, as: TokenFetcher
  alias Explorer.Market.{MarketHistory, Source}
  alias Explorer.Market.Source.Chainflow
  alias Plug.Conn

  @wpax "0x7D4B7B8CA7E1a24928Bb96D59249c7a5bd1DfBe6"
  @sid "0x86949e4CdB89496490890B67C9cfF63eD8efB4b1"

  setup do
    bypass = Bypass.open()
    old_source = Application.get_env(:explorer, Chainflow)
    old_adapter = Application.get_env(:tesla, :adapter)
    old_supply = Application.get_env(:explorer, :supply)
    old_tokens_enabled = :persistent_term.get(:market_token_fetcher_enabled, false)
    :persistent_term.put(:market_token_fetcher_enabled, true)

    config = [
      base_url: "http://localhost:#{bypass.port}",
      coin_id: "paxeer",
      secondary_coin_id: "sidiora",
      coin_symbol: "PAX",
      secondary_coin_symbol: "SID",
      tokens: [[@wpax, "PAX"], [@sid, "SID"]]
    ]

    Application.put_env(:explorer, Chainflow, config)
    Application.put_env(:explorer, :supply, Explorer.Chain.Supply.ProofOfAuthority)
    Application.put_env(:tesla, :adapter, Tesla.Adapter.Mint)

    on_exit(fn ->
      restore(:explorer, Chainflow, old_source)
      restore(:explorer, :supply, old_supply)
      :persistent_term.put(:market_token_fetcher_enabled, old_tokens_enabled)
      restore(:tesla, :adapter, old_adapter)
    end)

    wpax =
      insert(:token,
        contract_address: build(:address, hash: @wpax),
        symbol: "WPAX",
        decimals: 6,
        total_supply: 250_000_000,
        fiat_value: nil,
        circulating_market_cap: nil,
        volume_24h: nil
      )

    sid =
      insert(:token,
        contract_address: build(:address, hash: @sid),
        symbol: "SID",
        decimals: 18,
        total_supply: Decimal.new("400000000000000000000"),
        fiat_value: nil,
        circulating_market_cap: nil,
        volume_24h: nil
      )

    data =
      start_supervised!({Agent, fn -> %{pax: "2.5", sid: "4", volume: "120", history: :candles, sid_supply: "400"} end})

    Bypass.expect(bypass, fn conn ->
      conn = Conn.fetch_query_params(conn)
      values = Agent.get(data, & &1)
      parts = String.split(conn.request_path, "/", trim: true)

      {market, route} =
        case parts do
          ["api", "v3", "coins", "paxeer"] -> {"pax", "coin"}
          ["api", "v3", "coins", "sidiora"] -> {"sid", "coin"}
          ["api", market, "history"] when market in ["pax", "sid", "native-pax"] -> {market, "history"}
        end

      assert market in ["pax", "sid", "native-pax"]
      price = if market == "sid", do: values.sid, else: values.pax

      body =
        case route do
          "coin" ->
            %{
              "name" => if(market == "sid", do: "Sidiora", else: "Paxeer"),
              "symbol" => if(market == "sid", do: "sid", else: "pax"),
              "market_data" => %{
                "current_price" => %{"usd" => price},
                "market_cap" => %{"usd" => Map.get(values, :cap)},
                "total_volume" => %{"usd" => values.volume},
                "circulating_supply" => if(market == "sid", do: values.sid_supply),
                "last_updated" => "2026-01-02T00:00:00Z"
              }
            }

          "history" ->
            assert conn.query_params["symbol"] == if(market == "sid", do: "SID", else: "PAX")
            assert conn.query_params["resolution"] == "1D"

            assert String.to_integer(conn.query_params["to"]) - String.to_integer(conn.query_params["from"]) ==
                     2 * 86_400

            case values.history do
              :candles ->
                %{
                  "s" => "ok",
                  "t" => [1_767_225_600, 1_767_312_000],
                  "o" => ["1", "2"],
                  "c" => ["2", price],
                  "h" => ["3", "5"],
                  "l" => ["1", "1"],
                  "v" => [10, 20]
                }

              response ->
                response
            end
        end

      Conn.resp(conn, 200, Jason.encode!(body))
    end)

    {:ok, bypass: bypass, data: data, wpax: wpax, sid: sid, config: config}
  end

  test "native and secondary quotes use the feed and backend supplies", %{sid: sid} do
    assert Chainflow.native_coin_fetching_enabled?()
    assert Chainflow.secondary_coin_fetching_enabled?()
    assert Chainflow.tokens_fetching_enabled?()
    assert Chainflow.native_coin_price_history_fetching_enabled?()
    assert Chainflow.secondary_coin_price_history_fetching_enabled?()
    assert Chainflow.market_cap_history_fetching_enabled?()
    assert {:ok, native} = Chainflow.fetch_native_coin()
    assert native.symbol == "PAX"
    assert Decimal.equal?(native.fiat_value, "2.5")
    assert Decimal.equal?(native.market_cap, Decimal.mult(Chain.circulating_supply(), "2.5"))
    assert native.last_updated == ~U[2026-01-02 00:00:00Z]
    assert is_nil(native.volume_24h)
    assert native.tvl == nil
    assert {:ok, secondary} = Chainflow.fetch_secondary_coin()
    assert secondary.symbol == "SID"
    assert Decimal.equal?(secondary.fiat_value, 4)
    assert Decimal.equal?(secondary.available_supply, Decimal.div(sid.total_supply, Decimal.new("1000000000000000000")))
    assert Decimal.equal?(secondary.market_cap, 1600)
    assert is_nil(secondary.volume_24h)
  end

  test "a native market cap and volume never cross into the wrapper", %{data: data} do
    Agent.update(data, &Map.put(&1, :cap, "2270000000"))
    assert {:ok, native} = Chainflow.fetch_native_coin()
    assert Decimal.equal?(native.market_cap, 2_270_000_000)
    assert is_nil(native.volume_24h)
    assert {:ok, _, false, [wrapper]} = Chainflow.fetch_tokens(nil, 1)
    assert Decimal.equal?(wrapper.circulating_market_cap, 625)
    assert is_nil(wrapper.volume_24h)
  end

  test "token intervals import WPAX and SID prices and scaled market caps without volume", context do
    state = token_state()
    assert {:noreply, state} = TokenFetcher.handle_info({:fetch, 0}, state)
    assert_token(context.wpax, "2.5", 625)
    assert_token(context.sid, 4, 1600)
    Agent.update(context.data, &%{&1 | pax: "3", sid: "5", volume: "240"})
    assert {:noreply, _} = TokenFetcher.handle_info({:fetch, 0}, state)
    assert_token(context.wpax, 3, 750)
    assert_token(context.sid, 5, 2000)
    assert Repo.get!(ChainToken, context.wpax.contract_address_hash).symbol == "WPAX"
  end

  test "a market refresh clears volume even when the price did not change", %{sid: sid, wpax: wpax} do
    assert {:noreply, state} = TokenFetcher.handle_info({:fetch, 0}, token_state())

    for volume <- [120, 240] do
      for token <- [sid, wpax] do
        token |> Ecto.Changeset.change(volume_24h: Decimal.new(volume)) |> Repo.update!()
        assert Decimal.equal?(Repo.reload!(token).volume_24h, volume)
      end

      assert {:noreply, _} = TokenFetcher.handle_info({:fetch, 0}, state)

      for {token, price} <- [{sid, "4"}, {wpax, "2.5"}] do
        stored = Repo.reload!(token)
        assert is_nil(stored.volume_24h)
        assert stored.name == token.name
        assert Decimal.equal?(stored.decimals, token.decimals)
        assert Decimal.equal?(stored.fiat_value, price)
      end

      metadata = %{
        contract_address_hash: sid.contract_address_hash,
        type: sid.type,
        symbol: "SID#{volume}",
        volume_24h: volume
      }

      assert {:ok, _} = Chain.import(%{tokens: %{params: [metadata]}})
      stored = Repo.reload!(sid)
      assert stored.symbol == metadata.symbol
      assert is_nil(stored.volume_24h)
      assert Decimal.equal?(stored.fiat_value, 4)
    end
  end

  test "token batches resume and restart after the final batch" do
    assert {:ok, remaining, false, [wpax]} = Chainflow.fetch_tokens(nil, 1)
    assert to_string(wpax.contract_address_hash) == String.downcase(@wpax)
    assert {:ok, nil, true, [sid]} = Chainflow.fetch_tokens(remaining, 1)
    assert to_string(sid.contract_address_hash) == String.downcase(@sid)
    assert {:ok, _, false, [_]} = Chainflow.fetch_tokens(nil, 1)
  end

  test "native, secondary and market cap histories retain candle prices and caps" do
    assert {:ok, native} = Chainflow.fetch_native_coin_price_history(2)
    assert {:ok, secondary} = Chainflow.fetch_secondary_coin_price_history(2)
    assert {:ok, caps} = Chainflow.fetch_market_cap_history(2)
    assert length(native) == 2
    assert length(secondary) == 2
    assert Enum.map(native, & &1.date) == [~D[2026-01-01], ~D[2026-01-02]]
    assert Decimal.equal?(hd(native).opening_price, 1)
    assert Decimal.equal?(List.last(native).closing_price, "2.5")
    assert Decimal.equal?(List.last(secondary).closing_price, 4)
    assert Decimal.equal?(List.last(secondary).market_cap, 1600)
    assert Enum.all?(secondary, & &1.secondary_coin)
    assert caps == Enum.map(native, &Map.take(&1, [:date, :market_cap]))
    assert {:ok, {4, _}} = MarketHistory.bulk_insert(native ++ secondary)
    assert Decimal.equal?(MarketHistory.price_at_date(~D[2026-01-02], true).market_cap, 1600)
  end

  test "missing feed fields remain nil in quotes and token rows", context do
    Agent.update(context.data, &%{&1 | volume: nil})
    assert {:ok, quote} = Chainflow.fetch_native_coin()
    assert quote.volume_24h == nil
    assert quote.btc_value == nil
    assert quote.image_url == nil
    assert {:noreply, _} = TokenFetcher.handle_info({:fetch, 0}, token_state())
    assert Repo.get!(ChainToken, context.wpax.contract_address_hash).volume_24h == nil
    assert Repo.get!(ChainToken, context.sid.contract_address_hash).volume_24h == nil
    Agent.update(context.data, &%{&1 | pax: nil})
    assert {:ok, quote} = Chainflow.fetch_native_coin()
    assert quote.fiat_value == nil
    assert quote.market_cap == nil
  end

  test "unknown token supply leaves market cap nil", %{sid: sid, data: data} do
    Agent.update(data, &%{&1 | sid_supply: nil})
    sid |> Ecto.Changeset.change(total_supply: nil) |> Repo.update!()
    assert {:ok, quote} = Chainflow.fetch_secondary_coin()
    assert quote.available_supply == nil
    assert quote.market_cap == nil
    assert {:ok, nil, true, [_wpax, token]} = Chainflow.fetch_tokens(nil, 2)
    assert token.circulating_market_cap == nil
    assert Decimal.equal?(token.fiat_value, 4)
  end

  test "unreachable coin and history feeds leave stored token rows unchanged", context do
    assert {:noreply, state} = TokenFetcher.handle_info({:fetch, 0}, token_state())
    before = Enum.map([context.wpax, context.sid], &Repo.get!(ChainToken, &1.contract_address_hash))
    Bypass.down(context.bypass)
    assert {:error, _} = Chainflow.fetch_native_coin()
    assert {:error, _} = Chainflow.fetch_secondary_coin()
    assert {:error, _} = Chainflow.fetch_native_coin_price_history(2)
    assert {:error, _} = Chainflow.fetch_secondary_coin_price_history(2)
    assert {:error, _} = Chainflow.fetch_market_cap_history(2)
    assert {:noreply, ^state} = TokenFetcher.handle_info({:fetch, 5}, state)
    assert Enum.map([context.wpax, context.sid], &Repo.get!(ChainToken, &1.contract_address_hash)) == before
  end

  test "a secondary coin error prevents importing a partially fetched batch", context do
    Bypass.expect(context.bypass, "GET", "/api/v3/coins/sidiora", fn conn -> Conn.resp(conn, 503, "unavailable") end)
    before = Enum.map([context.wpax, context.sid], &Repo.get!(ChainToken, &1.contract_address_hash))
    assert {:error, _} = Chainflow.fetch_tokens(nil, 2)
    assert {:noreply, _} = TokenFetcher.handle_info({:fetch, 5}, token_state())
    assert Enum.map([context.wpax, context.sid], &Repo.get!(ChainToken, &1.contract_address_hash)) == before
  end

  test "history distinguishes no data from malformed candles", %{data: data} do
    Agent.update(data, &%{&1 | history: %{"s" => "no_data"}})
    assert {:ok, []} = Chainflow.fetch_native_coin_price_history(2)
    Agent.update(data, &%{&1 | history: %{"s" => "ok", "t" => [1], "o" => [], "c" => [2]}})
    assert {:error, _} = Chainflow.fetch_native_coin_price_history(2)
    Agent.update(data, &%{&1 | history: %{"s" => "error", "errmsg" => "unavailable"}})
    assert {:error, _} = Chainflow.fetch_market_cap_history(2)
  end

  test "native market override preserves coin quotes and wrapped native token figures", %{config: config} do
    Application.put_env(:explorer, Chainflow, Keyword.put(config, :market, "native-pax"))
    assert {:ok, native} = Chainflow.fetch_native_coin()
    assert Decimal.equal?(native.fiat_value, "2.5")
    assert {:ok, nil, true, [wpax, _sid]} = Chainflow.fetch_tokens(nil, 2)
    assert Decimal.equal?(wpax.fiat_value, native.fiat_value)
    assert {:ok, secondary} = Chainflow.fetch_secondary_coin()
    assert secondary.symbol == "SID"
    assert {:ok, [_first, _last]} = Chainflow.fetch_native_coin_price_history(2)
  end

  test "source selection recognizes Chainflow for each supported market stream" do
    old = Application.get_env(:explorer, Source)

    Application.put_env(:explorer, Source,
      native_coin_source: Chainflow,
      secondary_coin_source: Chainflow,
      tokens_source: Chainflow,
      native_coin_history_source: Chainflow,
      secondary_coin_history_source: Chainflow,
      market_cap_history_source: Chainflow
    )

    on_exit(fn -> restore(:explorer, Source, old) end)
    assert Source.native_coin_source() == Chainflow
    assert Source.secondary_coin_source() == Chainflow
    assert Source.tokens_source() == Chainflow
    assert Source.native_coin_price_history_source() == Chainflow
    assert Source.secondary_coin_price_history_source() == Chainflow
    assert Source.market_cap_history_source() == Chainflow
    assert {:ok, _} = Source.native_coin_source().fetch_native_coin()
  end

  defp token_state do
    %TokenFetcher{source: Chainflow, max_batch_size: 2, interval: 60_000, refetch_interval: 60_000}
  end

  defp assert_token(token, price, cap) do
    stored = Repo.get!(ChainToken, token.contract_address_hash)
    assert Decimal.equal?(stored.fiat_value, price)
    assert Decimal.equal?(stored.circulating_market_cap, cap)
    assert is_nil(stored.volume_24h)
  end

  defp restore(app, key, nil), do: Application.delete_env(app, key)
  defp restore(app, key, value), do: Application.put_env(app, key, value)
end
