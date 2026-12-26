defmodule BlockScoutWeb.API.V2.StatsControllerTest do
  use BlockScoutWeb.ConnCase

  alias Explorer.Market.{MarketHistoryCache, Token}
  alias Explorer.Market.Fetcher.Coin

  alias Explorer.Chain.Address
  alias Explorer.Chain.Cache.Counters.{AddressesCount, AverageBlockTime, TransactionsCount}
  alias Explorer.Chain.PaxeerX.PriceFeed
  alias Explorer.Chain.Transaction.History.{TodayStats, TransactionStats}

  @feeder "0xb97e177fe6e701db2cf85c1ba1307688166318cc"
  @feeder_bech32 "pax1h9lpwllxuuqakt8ctsd6zvrk3qtxxxxvyfs9jc"

  describe "/stats" do
    setup do
      start_supervised!(AddressesCount)
      start_supervised!(AverageBlockTime)

      Application.put_env(:explorer, AverageBlockTime, enabled: true, cache_period: 1_800_000)

      on_exit(fn ->
        Application.put_env(:explorer, AverageBlockTime, enabled: false, cache_period: 1_800_000)
      end)

      :ok
    end

    test "total_transactions counts the price-feed submissions ever stored", %{conn: conn} do
      TransactionsCount.set_count(10)

      on_exit(fn ->
        Supervisor.terminate_child(Explorer.Supervisor, TransactionsCount.child_id())
        Supervisor.restart_child(Explorer.Supervisor, TransactionsCount.child_id())
      end)

      assert json_response(get(conn, "/api/v2/stats"), 200)["total_transactions"] == "10"

      block = insert(:block)
      assert {:ok, 2} = PriceFeed.replace_block_updates(block, [submission(0), submission(1)])

      assert json_response(get(conn, "/api/v2/stats"), 200)["total_transactions"] == "12"
    end

    test "UTC day and durable total include both parts while the daily legend uses the closed day", %{conn: conn} do
      now = DateTime.utc_now()
      yesterday = Date.add(DateTime.to_date(now), -1)
      Explorer.Repo.insert_all(TransactionStats, [%{date: yesterday, number_of_transactions: 70, gas_used: 42}])
      block = insert(:block, timestamp: now)
      insert(:transaction) |> with_block(block, gas_used: 21_000)
      assert {:ok, 2} = PriceFeed.replace_block_updates(block, [submission(0), submission(1)])

      assert %{
               "transactions_today" => nil,
               "evm_transactions_today" => nil,
               "price_submissions_today" => nil,
               "gas_used_today" => nil
             } =
               json_response(get(conn, "/api/v2/stats"), 200)

      assert :updated = TodayStats.renew(now)
      response = json_response(get(conn, "/api/v2/stats"), 200)
      assert response["transactions_today"] == "3"
      assert response["evm_transactions_today"] == "1"
      assert response["price_submissions_today"] == "2"
      assert response["gas_used_today"] == "21000"
      assert response["total_price_submissions"] == "2"

      assert String.to_integer(response["total_transactions"]) ==
               String.to_integer(response["total_evm_transactions"]) + 2

      assert [%{date: ^yesterday, number_of_transactions: 70}] = BlockScoutWeb.API.V2.Helper.get_transaction_stats()
    end

    test "get all fields", %{conn: conn} do
      insert(:block, number: 10, consensus: true)
      insert(:block, number: 11, consensus: true)
      insert(:block, number: 500, consensus: true)
      insert(:block, number: 600, consensus: false)

      request = get(conn, "/api/v2/stats")
      assert response = json_response(request, 200)

      assert response["total_blocks"] == "500"
      assert Map.has_key?(response, "total_addresses")
      assert Map.has_key?(response, "total_transactions")
      assert Map.has_key?(response, "average_block_time")
      assert Map.has_key?(response, "coin_price")
      assert Map.has_key?(response, "total_gas_used")
      assert Map.has_key?(response, "transactions_today")
      assert Map.has_key?(response, "gas_used_today")
      assert Map.has_key?(response, "gas_prices")
      assert Map.has_key?(response, "static_gas_price")
      assert Map.has_key?(response, "market_cap")
      assert Map.has_key?(response, "network_utilization_percentage")
    end
  end

  describe "/stats/charts/market" do
    setup do
      configuration = [
        {Coin, [enabled: true, store: :ets, table_name: :stats_market_chart_rates]},
        {MarketHistoryCache, [cache_period: 60_000]},
        {:supply, Explorer.Chain.Supply.ExchangeRate}
      ]

      previous_configuration = Enum.map(configuration, fn {key, _} -> {key, Application.fetch_env(:explorer, key)} end)
      history_enabled = :persistent_term.get(:market_history_fetcher_enabled, nil)
      cache_name = MarketHistoryCache.cache_name()
      cache_keys = [MarketHistoryCache.data_key(), MarketHistoryCache.updated_at_key()]
      cached_values = Enum.map(cache_keys, fn key -> {key, ConCache.get(cache_name, key)} end)

      on_exit(fn ->
        Enum.each(previous_configuration, fn
          {key, {:ok, value}} -> Application.put_env(:explorer, key, value)
          {key, :error} -> Application.delete_env(:explorer, key)
        end)

        if is_nil(history_enabled) do
          :persistent_term.erase(:market_history_fetcher_enabled)
        else
          :persistent_term.put(:market_history_fetcher_enabled, history_enabled)
        end

        Enum.each(cached_values, fn
          {key, nil} -> ConCache.delete(cache_name, key)
          {key, value} -> ConCache.put(cache_name, key, value)
        end)
      end)

      Enum.each(configuration, fn {key, value} -> Application.put_env(:explorer, key, value) end)
      :ets.new(Coin.table_name(), [:set, :named_table, :public])
      :persistent_term.put(:market_history_fetcher_enabled, true)
      Enum.each(cache_keys, &ConCache.delete(cache_name, &1))
      :ok
    end

    test "keeps stored closing prices when the current rate is unknown", %{conn: conn} do
      today = insert(:market_history, closing_price: Decimal.new("5.25"), market_cap: nil, tvl: nil)

      yesterday =
        insert(:market_history,
          date: Date.add(today.date, -1),
          closing_price: Decimal.new("4.25"),
          market_cap: nil,
          tvl: nil
        )

      assert Explorer.Market.get_coin_exchange_rate() == Token.null()

      response = get(conn, "/api/v2/stats/charts/market") |> json_response(200)

      assert response == %{
               "chart_data" => [
                 %{
                   "date" => Date.to_iso8601(today.date),
                   "closing_price" => "5.25",
                   "market_cap" => nil,
                   "tvl" => nil
                 },
                 %{
                   "date" => Date.to_iso8601(yesterday.date),
                   "closing_price" => "4.25",
                   "market_cap" => nil,
                   "tvl" => nil
                 }
               ],
               "available_supply" => 0
             }
    end

    test "uses the current fiat value only for the newest closing price", %{conn: conn} do
      today = insert(:market_history, closing_price: Decimal.new("5.25"), market_cap: nil, tvl: nil)

      yesterday =
        insert(:market_history,
          date: Date.add(today.date, -1),
          closing_price: Decimal.new("4.25"),
          market_cap: nil,
          tvl: nil
        )

      token = %{Token.null() | fiat_value: Decimal.new("7.5"), available_supply: Decimal.new(100)}
      ref = make_ref()
      assert {:noreply, _} = Coin.handle_info({ref, {{:ok, token}, false}}, %Coin{tasks: %{ref => false}})
      assert Explorer.Market.get_coin_exchange_rate().fiat_value == token.fiat_value

      response = get(conn, "/api/v2/stats/charts/market") |> json_response(200)

      assert response == %{
               "chart_data" => [
                 %{
                   "date" => Date.to_iso8601(today.date),
                   "closing_price" => "7.5",
                   "market_cap" => "750.0",
                   "tvl" => nil
                 },
                 %{
                   "date" => Date.to_iso8601(yesterday.date),
                   "closing_price" => "4.25",
                   "market_cap" => "425.00",
                   "tvl" => nil
                 }
               ],
               "available_supply" => "100"
             }
    end

    test "get empty data", %{conn: conn} do
      request = get(conn, "/api/v2/stats/charts/market")
      assert response = json_response(request, 200)

      assert response["chart_data"] == []
    end
  end

  describe "/stats/charts/transactions" do
    test "daily rows expose the split and preserve an ambiguous whole", %{conn: conn} do
      recent = Date.add(Date.utc_today(), -1)
      old = Date.add(recent, -1)

      Explorer.Repo.insert_all(TransactionStats, [
        %{date: recent, number_of_transactions: 8, price_submissions_count: 5},
        %{date: old, number_of_transactions: 4}
      ])

      response = json_response(get(conn, "/api/v2/stats/charts/transactions"), 200)

      assert response["chart_data"] == [
               %{
                 "date" => Date.to_iso8601(recent),
                 "transactions_count" => 8,
                 "evm_transactions_count" => 3,
                 "price_submissions_count" => 5
               },
               %{
                 "date" => Date.to_iso8601(old),
                 "transactions_count" => 4,
                 "evm_transactions_count" => nil,
                 "price_submissions_count" => nil
               }
             ]
    end

    test "get empty data", %{conn: conn} do
      request = get(conn, "/api/v2/stats/charts/transactions")
      assert response = json_response(request, 200)

      assert response["chart_data"] == []
    end
  end

  describe "/stats/hot-smart-contracts" do
    import Explorer.Factory
    alias Explorer.Repo
    alias Explorer.Stats.HotSmartContracts

    setup do
      init_value = Application.get_env(:block_scout_web, :hide_scam_addresses)
      on_exit(fn -> Application.put_env(:block_scout_web, :hide_scam_addresses, init_value) end)
      :ok
    end

    defp insert_hot_smart_contracts_daily(count, date \\ Date.utc_today(), scam \\ 0) do
      addresses = Enum.map(1..count, fn _ -> insert(:address) end)

      Enum.each(addresses, fn addr ->
        %HotSmartContracts{
          date: date,
          contract_address_hash: addr.hash,
          transactions_count: 1,
          total_gas_used: Decimal.new(21_000)
        }
        |> HotSmartContracts.changeset(%{})
        |> Repo.insert!()
      end)

      addresses
      |> Enum.take(-scam)
      |> Enum.each(fn addr -> insert(:scam_badge_to_address, address_hash: addr.hash) end)

      addresses
    end

    defp insert_transactions_in_last_seconds(count, seconds_ago, scam \\ 0) do
      now = DateTime.utc_now()
      from_ts = DateTime.add(now, -seconds_ago, :second)

      # Ensure strict boundary blocks exist
      some_block_in_beginning = insert(:block, timestamp: DateTime.add(from_ts, -1, :second))
      _from_block = insert(:block, timestamp: DateTime.add(from_ts, 1, :second))
      to_block = insert(:block, timestamp: DateTime.add(now, -1, :second))

      addresses = Enum.map(1..count, fn _ -> insert(:contract_address) end)

      Enum.each(addresses, fn addr ->
        insert(:transaction, to_address: addr)
        |> with_block(to_block, gas_used: 21_000)
      end)

      insert(:transaction, to_address: insert(:contract_address))
      |> with_block(some_block_in_beginning, gas_used: 21_000)

      addresses
      |> Enum.take(-scam)
      |> Enum.each(fn addr -> insert(:scam_badge_to_address, address_hash: addr.hash) end)

      addresses
    end

    test "empty stats works for short scale", %{conn: conn} do
      request = get(conn, "/api/v2/stats/hot-smart-contracts", %{scale: "5m"})
      assert %{"items" => items, "next_page_params" => nil} = json_response(request, 200)
      assert length(items) == 0
    end

    test "empty stats works for long scale", %{conn: conn} do
      request = get(conn, "/api/v2/stats/hot-smart-contracts", %{scale: "7d"})
      assert %{"items" => items, "next_page_params" => nil} = json_response(request, 200)
      assert length(items) == 0
    end

    # Daily scales pagination
    test "1d pagination", %{conn: conn} do
      insert_hot_smart_contracts_daily(55)

      request = get(conn, "/api/v2/stats/hot-smart-contracts", %{scale: "1d"})
      assert %{"items" => items, "next_page_params" => next_page_params} = json_response(request, 200)

      assert length(items) == 50
      assert is_map(next_page_params)
      assert Map.has_key?(next_page_params, "contract_address_hash")
      assert Map.has_key?(next_page_params, "transactions_count")
      assert Map.has_key?(next_page_params, "total_gas_used")

      request = get(conn, "/api/v2/stats/hot-smart-contracts", Map.merge(next_page_params, %{scale: "1d"}))
      assert %{"items" => items, "next_page_params" => nil} = json_response(request, 200)
      assert length(items) == 5
    end

    test "7d pagination", %{conn: conn} do
      insert_hot_smart_contracts_daily(55)

      insert_hot_smart_contracts_daily(55, Date.add(Date.utc_today(), -8))

      request = get(conn, "/api/v2/stats/hot-smart-contracts", %{scale: "7d"})
      assert %{"items" => items, "next_page_params" => next_page_params} = json_response(request, 200)

      assert length(items) == 50
      assert is_map(next_page_params)

      request = get(conn, "/api/v2/stats/hot-smart-contracts", Map.merge(next_page_params, %{scale: "7d"}))
      assert %{"items" => items, "next_page_params" => nil} = json_response(request, 200)
      assert length(items) == 5
    end

    test "30d pagination", %{conn: conn} do
      insert_hot_smart_contracts_daily(55)

      insert_hot_smart_contracts_daily(55, Date.add(Date.utc_today(), -31))

      request = get(conn, "/api/v2/stats/hot-smart-contracts", %{scale: "30d"})
      assert %{"items" => items, "next_page_params" => next_page_params} = json_response(request, 200)

      assert length(items) == 50
      assert is_map(next_page_params)

      request = get(conn, "/api/v2/stats/hot-smart-contracts", Map.merge(next_page_params, %{scale: "30d"}))
      assert %{"items" => items, "next_page_params" => nil} = json_response(request, 200)
      assert length(items) == 5
    end

    # Daily scales scam toggle
    test "1d scam toggle respects cookie and hide config", %{conn: conn} do
      Application.put_env(:block_scout_web, :hide_scam_addresses, true)

      [normal | [scam | _]] = insert_hot_smart_contracts_daily(2, Date.utc_today(), 1)

      # Without cookie -> hide scam
      request1 = get(conn, "/api/v2/stats/hot-smart-contracts", %{scale: "1d"})
      resp1 = json_response(request1, 200)
      hashes1 = Enum.map(resp1["items"], fn %{"contract_address" => %{"hash" => h}} -> h end)
      assert Address.checksum(normal.hash) in hashes1
      refute Address.checksum(scam.hash) in hashes1

      # With cookie -> show scam
      request2 =
        conn
        |> put_req_cookie("show_scam_tokens", "true")
        |> get("/api/v2/stats/hot-smart-contracts", %{scale: "1d"})

      resp2 = json_response(request2, 200)
      hashes2 = Enum.map(resp2["items"], fn %{"contract_address" => %{"hash" => h}} -> h end)
      assert Address.checksum(normal.hash) in hashes2
      assert Address.checksum(scam.hash) in hashes2
    end

    # Seconds scales pagination (seed once covers all three)
    test "5m pagination", %{conn: conn} do
      insert_transactions_in_last_seconds(55, 300)

      request = get(conn, "/api/v2/stats/hot-smart-contracts", %{scale: "5m"})
      assert %{"items" => items, "next_page_params" => next_page_params} = json_response(request, 200)
      assert length(items) == 50
      assert is_map(next_page_params)

      request = get(conn, "/api/v2/stats/hot-smart-contracts", Map.merge(next_page_params, %{scale: "5m"}))
      assert %{"items" => items, "next_page_params" => nil} = json_response(request, 200)
      assert length(items) == 5
    end

    test "1h pagination", %{conn: conn} do
      insert_transactions_in_last_seconds(55, 3600)

      request = get(conn, "/api/v2/stats/hot-smart-contracts", %{scale: "1h"})
      assert %{"items" => items, "next_page_params" => next_page_params} = json_response(request, 200)
      assert length(items) == 50
      assert is_map(next_page_params)

      request = get(conn, "/api/v2/stats/hot-smart-contracts", Map.merge(next_page_params, %{scale: "1h"}))
      assert %{"items" => items, "next_page_params" => nil} = json_response(request, 200)
      assert length(items) == 5
    end

    test "3h pagination", %{conn: conn} do
      addresses = insert_transactions_in_last_seconds(55, 10800)

      addresses =
        Enum.map(addresses, fn addr -> to_string(addr.hash) end)

      request = get(conn, "/api/v2/stats/hot-smart-contracts", %{scale: "3h"})
      assert %{"items" => items, "next_page_params" => next_page_params} = json_response(request, 200)
      assert length(items) == 50
      assert is_map(next_page_params)

      request = get(conn, "/api/v2/stats/hot-smart-contracts", Map.merge(next_page_params, %{scale: "3h"}))
      assert %{"items" => items, "next_page_params" => nil} = json_response(request, 200)
      assert length(items) == 5
    end

    # Seconds scales scam toggle
    test "5m scam toggle respects cookie and hide config", %{conn: conn} do
      Application.put_env(:block_scout_web, :hide_scam_addresses, true)

      [normal | [scam | _]] = insert_transactions_in_last_seconds(2, 300, 1)

      request1 = get(conn, "/api/v2/stats/hot-smart-contracts", %{scale: "5m"})
      resp1 = json_response(request1, 200)
      hashes1 = Enum.map(resp1["items"], fn %{"contract_address" => %{"hash" => h}} -> h end)
      assert Address.checksum(normal.hash) in hashes1
      refute Address.checksum(scam.hash) in hashes1

      request2 =
        conn
        |> put_req_cookie("show_scam_tokens", "true")
        |> get("/api/v2/stats/hot-smart-contracts", %{scale: "5m"})

      resp2 = json_response(request2, 200)
      hashes2 = Enum.map(resp2["items"], fn %{"contract_address" => %{"hash" => h}} -> h end)
      assert Address.checksum(normal.hash) in hashes2
      assert Address.checksum(scam.hash) in hashes2
    end

    test "1h scam toggle respects cookie and hide config", %{conn: conn} do
      Application.put_env(:block_scout_web, :hide_scam_addresses, true)

      [normal | [scam | _]] = insert_transactions_in_last_seconds(2, 300, 1)

      request1 = get(conn, "/api/v2/stats/hot-smart-contracts", %{scale: "1h"})
      resp1 = json_response(request1, 200)
      hashes1 = Enum.map(resp1["items"], fn %{"contract_address" => %{"hash" => h}} -> h end)
      assert Address.checksum(normal.hash) in hashes1
      refute Address.checksum(scam.hash) in hashes1

      request2 =
        conn
        |> put_req_cookie("show_scam_tokens", "true")
        |> get("/api/v2/stats/hot-smart-contracts", %{scale: "1h"})

      resp2 = json_response(request2, 200)
      hashes2 = Enum.map(resp2["items"], fn %{"contract_address" => %{"hash" => h}} -> h end)
      assert Address.checksum(normal.hash) in hashes2
      assert Address.checksum(scam.hash) in hashes2
    end

    test "3h scam toggle respects cookie and hide config", %{conn: conn} do
      Application.put_env(:block_scout_web, :hide_scam_addresses, true)

      [normal | [scam | _]] = insert_transactions_in_last_seconds(2, 300, 1)

      request1 = get(conn, "/api/v2/stats/hot-smart-contracts", %{scale: "3h"})
      resp1 = json_response(request1, 200)
      hashes1 = Enum.map(resp1["items"], fn %{"contract_address" => %{"hash" => h}} -> h end)
      assert Address.checksum(normal.hash) in hashes1
      refute Address.checksum(scam.hash) in hashes1

      request2 =
        conn
        |> put_req_cookie("show_scam_tokens", "true")
        |> get("/api/v2/stats/hot-smart-contracts", %{scale: "3h"})

      resp2 = json_response(request2, 200)
      hashes2 = Enum.map(resp2["items"], fn %{"contract_address" => %{"hash" => h}} -> h end)
      assert Address.checksum(normal.hash) in hashes2
      assert Address.checksum(scam.hash) in hashes2
    end
  end

  defp submission(index, options \\ []) do
    %{
      hash: "0x" <> Base.encode16(:crypto.strong_rand_bytes(32), case: :lower),
      index: index,
      feeder_bech32: @feeder_bech32,
      feeder_hash: @feeder,
      status: Keyword.get(options, :status, 1),
      gas_used: Keyword.get(options, :gas_used, 100_000),
      gas_wanted: 200_000,
      observations: Keyword.get(options, :observations, [observation(0, 1)])
    }
  end

  defp observation(market_id, value) do
    %{
      market_id: market_id,
      accepted: true,
      sequence: value,
      index_price: value * 1_000_000_000_000_000_000,
      mark_price: (value + 1) * 1_000_000_000_000_000_000,
      source_timestamp_ms: 1_792_636_042_000 + value
    }
  end
end
