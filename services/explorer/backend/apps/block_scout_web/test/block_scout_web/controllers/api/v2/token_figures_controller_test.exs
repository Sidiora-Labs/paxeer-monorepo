defmodule BlockScoutWeb.API.V2.TokenFiguresControllerTest do
  use BlockScoutWeb.ConnCase

  alias Explorer.Market.{Token, TokenFigures}
  alias Explorer.Market.Fetcher.Coin
  alias Explorer.Market.Source.Chainflow

  @flip "0x81602dcc84bd6987d9e68e5b445e28a67584d6ba"
  @pool "0xb30172d04acc3be49c5671a912ab84cbffbb8c78"
  @sid "0x21f7b20a555199fa73a238b1a91fd0f549068fee"
  @now 1_798_440_600
  @watermark %{"observedAt" => "2026-12-28T06:50:00Z", "integrity" => "healthy", "height" => "123"}
  @pool_row %{
    "poolAddress" => @pool,
    "tokenAddress" => @flip,
    "quoteAssetAddress" => "0x85fcd13735f4309833a503ee804ea32395851479",
    "quoteAssetDecimals" => 6,
    "createdAt" => "2026-12-15T05:19:47Z"
  }
  @stats %{
    "poolAddress" => @pool,
    "spotPriceWad" => "1854482896240760",
    "txCount24h" => "39",
    "watermark" => @watermark,
    "windowEnd" => "2026-12-28T06:49:00Z",
    "sourceUpperPosition" => %{"height" => "122"}
  }

  setup context do
    bypass = Bypass.open()
    base = "http://127.0.0.1:#{bypass.port}"

    pairs = if context[:wrapped], do: [[@flip, "PAX"]], else: []

    config = [
      {:explorer, Explorer.Market.Source, [native_coin_source: Chainflow, secondary_coin_source: Chainflow]},
      {:explorer, Chainflow, [base_url: base, coin_symbol: "PAX", secondary_coin_symbol: "SID", tokens: pairs]},
      {:explorer, Coin, [store: :ets, enabled: true, table_name: :figures_test_quotes]},
      {:tesla, :adapter, Tesla.Adapter.Mint}
    ]

    for {app, key, value} <- config do
      old = Application.get_env(app, key)
      Application.put_env(app, key, value)
      on_exit(fn -> Application.put_env(app, key, old) end)
    end

    :ets.new(:figures_test_quotes, [:set, :named_table, :public])

    for {secondary, price} <- [{false, "2.93"}, {true, "0.35"}] do
      :ets.insert(
        :figures_test_quotes,
        {secondary,
         %{
           Token.null()
           | fiat_value: Decimal.new(price),
             available_supply: Decimal.new(80),
             market_cap: Decimal.new(100),
             last_updated: DateTime.from_unix!(@now)
         }}
      )
    end

    insert(:block,
      number: 123,
      hash: elem(Explorer.Chain.Hash.Full.cast("0x" <> String.duplicate("1", 64)), 1),
      timestamp: DateTime.from_unix!(@now)
    )

    for {address, symbol} <- [{@flip, "FLIP"}, {@sid, "SID"}] do
      insert(:token,
        contract_address: build(:address, hash: elem(Explorer.Chain.Hash.Address.cast(address), 1)),
        symbol: symbol,
        decimals: 6,
        total_supply: 100_000_000
      )
    end

    if context[:balances] do
      holder = insert(:address, fetched_coin_balance: 2_000_000_000_000_000_000)

      for address <- [@flip, @sid] do
        Explorer.Repo.insert!(%Explorer.Chain.Address.CurrentTokenBalance{
          address_hash: holder.hash,
          token_contract_address_hash: elem(Explorer.Chain.Hash.Address.cast(address), 1),
          value: Decimal.new(2_500_000),
          token_type: "ERC-20",
          block_number: 123
        })
      end
    end

    stored = insert(:token, symbol: "OTHER", fiat_value: Decimal.new("5.25"))
    insert(:token, type: "ERC-721")
    state = start_supervised!({Agent, fn -> %{mode: context[:mode], now: @now, calls: []} end})

    Bypass.expect(bypass, fn conn ->
      mode = Agent.get_and_update(state, fn data -> {data.mode, %{data | calls: [conn.request_path | data.calls]}} end)
      reply(conn, mode)
    end)

    opts = if context[:off], do: [api_url: "", metadata_url: ""], else: [api_url: base, metadata_url: base]
    pid = start_supervised!({TokenFigures, [clock: fn -> Agent.get(state, & &1.now) end] ++ opts})
    eventually(fn -> match?({:ok, _}, TokenFigures.read({:overview, @flip})) end)
    {:ok, stored: to_string(stored.contract_address_hash), server: pid, state: state}
  end

  defp reply(%{request_path: "/api/sid/history"} = conn, :sid_down), do: resp(conn, 503, "")

  defp reply(%{request_path: "/api/" <> _} = conn, _) do
    reply_json(conn, %{s: "ok", t: [1_798_437_600], o: [1], h: [3], l: [1], c: [2], v: [999]})
  end

  defp reply(conn, :throttle), do: conn |> put_resp_header("retry-after", "140") |> resp(429, "")
  defp reply(conn, :down), do: resp(conn, 503, "")
  defp reply(conn, :nonsense), do: resp(conn, 200, "{")

  defp reply(%{request_path: "/v2/pools"} = conn, mode) do
    pool = if mode == :unsupported, do: Map.put(@pool_row, "quoteAssetAddress", @sid), else: @pool_row
    reply_json(conn, %{data: %{items: [pool]}, watermark: @watermark, nextCursor: if(mode == :repeat, do: "again")})
  end

  defp reply(%{request_path: "/v2/pools/stats:batch"} = conn, mode) do
    {:ok, body, conn} = read_body(conn)
    assert Jason.decode!(body) == %{"poolAddresses" => [@pool]}

    rows =
      case mode do
        :quiet ->
          [
            Map.merge(@stats, %{
              "windowEnd" => "2026-12-25T00:00:00Z",
              "volume24hRaw" => "123",
              "watermark" => %{"observedAt" => "2026-12-25T00:01:00Z"}
            })
          ]

        :missing ->
          []

        :duplicate ->
          [@stats, @stats]

        :quarantine ->
          [Map.put(@stats, "quarantined", true)]

        :other ->
          [Map.put(@stats, "poolAddress", @flip)]

        _ ->
          [@stats]
      end

    reply_json(conn, %{data: %{items: rows, missing: []}})
  end

  defp reply(%{request_path: "/v2/pools/" <> @pool <> "/trades"} = conn, _) do
    rows =
      for i <- 1..2 do
        %{
          poolAddress: @pool,
          side: "sell",
          sender: @sid,
          tokenAmountRaw: "100000",
          usdlAmountRaw: "184",
          position: %{
            height: "123",
            blockHash: "0x" <> String.duplicate(to_string(i), 64),
            transactionIndex: "0",
            logIndex: to_string(i),
            transactionHash: "0x" <> String.duplicate("3", 64)
          }
        }
      end

    reply_json(conn, %{data: %{items: rows}})
  end

  defp reply(%{request_path: "/v2/pools/" <> _} = conn, _) do
    price = %{numerator: "5", denominator: "10"}

    start =
      if fetch_query_params(conn).query_params["interval"] == "1d",
        do: "2026-12-15T00:00:00Z",
        else: "2026-12-28T06:00:00Z"

    reply_json(conn, %{
      data: %{
        items: [
          %{
            poolAddress: @pool,
            start: start,
            open: price,
            high: price,
            low: price,
            close: price,
            buyVolumeUsdlRaw: "4",
            sellVolumeUsdlRaw: "5"
          }
        ]
      }
    })
  end

  defp reply(conn, _) do
    reply_json(conn, %{data: %{items: [], description: "Example"}})
  end

  defp reply_json(conn, value), do: resp(conn, 200, Jason.encode!(value))
  defp eventually(fun, tries \\ 200)
  defp eventually(fun, 0), do: assert(fun.())

  defp eventually(fun, tries) do
    unless fun.() do
      Process.sleep(10)
      eventually(fun, tries - 1)
    end
  end

  defp ready do
    eventually(fn ->
      match?({:ok, _}, TokenFigures.read({:overview, @flip})) and overview(@flip)["price_usd"] != nil
    end)
  end

  defp overview(address),
    do: get(build_conn(), "/api/v2/tokens/#{address}/overview") |> Phoenix.ConnTest.json_response(200)

  defp calls(state), do: Agent.get(state, & &1.calls)

  test "one snapshot serves overview and list for both feeds, a pool and a stored price", %{
    stored: stored,
    state: state
  } do
    ready()
    eventually(fn -> map_size(:sys.get_state(TokenFigures).tasks) == 0 end)
    before_reads = calls(state)
    conn = get(build_conn(), "/api/v2/market/tokens")
    assert get_resp_header(conn, "cache-control") == ["public, max-age=15"]
    assert %{"items" => items, "updated_at" => @now} = json_response(conn, 200)
    assert length(items) == 4
    assert Enum.uniq_by(items, & &1["address"]) == items

    for {address, price} <- [
          {"native", "2.93"},
          {@sid, "0.35"},
          {String.upcase(@flip), "0.00185448289624076"},
          {stored, nil}
        ] do
      response = get(build_conn(), "/api/v2/tokens/#{address}/overview")
      assert get_resp_header(response, "cache-control") == ["public, max-age=15"]
      row = json_response(response, 200)
      assert row["price_usd"] == price
      [item] = Enum.filter(items, &(&1["address"] == row["address"]))
      assert Map.drop(item, ["spark"]) == Map.drop(row, ["about", "links"])
    end

    assert overview("native")["market_cap_usd"] == "234.4"
    assert overview(@sid)["market_cap_usd"] == "35"
    assert overview(stored)["stored_price_usd"] == "5.25"
    assert overview(stored)["price_source"] == nil
    assert calls(state) == before_reads
    assert %{"message" => "Not found"} = get(build_conn(), "/api/v2/tokens/#{@pool}/overview") |> json_response(404)
  end

  @tag off: true, wrapped: true
  test "configured native wrappers use the live price but their own supply" do
    assert %{
             "price_source" => "chainflow",
             "price_usd" => "2.93",
             "total_supply" => "100",
             "market_cap_usd" => "293",
             "circulating_supply" => nil,
             "volume_24h_usd" => nil
           } = overview(@flip)
  end

  @tag off: true
  test "empty base never contacts launchpad", %{state: state} do
    assert overview(@flip)["price_usd"] == nil
    assert overview(@sid)["price_usd"] == "0.35"
    assert Enum.all?(calls(state), &String.starts_with?(&1, "/api/"))
  end

  @tag mode: :down
  test "failed startup, recovery, invalid snapshots and expiry", %{server: server, state: state} do
    assert overview(@flip)["price_usd"] == nil
    poll(server, state, nil)
    ready()
    good = overview(@flip)

    for mode <- [:down, :nonsense, :missing, :quarantine, :duplicate, :other] do
      poll(server, state, mode)
      assert overview(@flip) == good
    end

    Agent.update(state, &%{&1 | now: @now + 901})
    poll(server, state, :down)
    assert overview(@flip)["price_usd"] == nil
    poll(server, state, nil)
    ready()
  end

  @tag mode: :repeat
  test "cursor cycles stop after one repeat", %{state: state, server: server} do
    eventually(fn -> :pools not in Map.values(:sys.get_state(server).tasks) end)
    assert Enum.count(calls(state), &(&1 == "/v2/pools")) == 2
  end

  test "a healthy native feed does not rearm warnings for a continuing secondary outage", %{
    server: server,
    state: state
  } do
    eventually(fn -> map_size(:sys.get_state(server).tasks) == 0 end)

    log =
      ExUnit.CaptureLog.capture_log(fn ->
        for mode <- [:sid_down, :sid_down, :sid_down, nil, :sid_down] do
          Agent.update(state, &%{&1 | mode: mode})
          send(server, :history)
          eventually(fn -> map_size(:sys.get_state(server).tasks) == 0 end)
          assert overview(@sid)["price_usd"] == "0.35"
          assert overview("native")["price_usd"] == "2.93"
        end
      end)

    assert length(Regex.scan(~r/Market refresh unavailable: chainflow/, log)) == 2
  end

  defp poll(server, state, mode) do
    eventually(fn -> :pools not in Map.values(:sys.get_state(server).tasks) end)
    Agent.update(state, &%{&1 | mode: mode})
    send(server, :poll)
    eventually(fn -> :pools not in Map.values(:sys.get_state(server).tasks) end)
  end

  test "candles validate ranges, return empty for an unpriced token and expose the first day", %{
    stored: stored,
    server: pid
  } do
    ready()
    for _ <- 1..3, do: send(pid, :detail)

    eventually(fn ->
      Map.has_key?(:sys.get_state(pid).details, {:days, @flip}) && map_size(:sys.get_state(pid).tasks) == 0
    end)

    for address <- ["native", @sid, String.upcase(@flip)] do
      response = get(build_conn(), "/api/v2/tokens/#{address}/candles?resolution=1h")
      assert %{"resolution" => "1h", "items" => [row], "first_t" => first} = json_response(response, 200)
      assert first <= row["t"]
      if address == String.upcase(@flip), do: assert(first == 1_797_292_800)
      if address != String.upcase(@flip), do: assert(row["v"] == nil)
    end

    assert %{"items" => [], "first_t" => nil} =
             get(build_conn(), "/api/v2/tokens/#{stored}/candles?resolution=1m") |> json_response(200)

    assert %{"message" => "Not found"} =
             get(build_conn(), "/api/v2/tokens/#{@pool}/candles?resolution=1h") |> json_response(404)

    for query <- ["resolution=wrong", "resolution=1d&from=2&to=1", "resolution=1m&from=abc", "resolution=1d&to=abc"] do
      assert %{"errors" => [_ | _]} = get(build_conn(), "/api/v2/tokens/native/candles?" <> query) |> json_response(422)
    end
  end

  test "concurrent rounded range misses share one source call and untrusted traffic is capped", %{
    state: state,
    server: pid
  } do
    ready()
    for _ <- 1..3, do: send(pid, :detail)

    eventually(fn ->
      Map.has_key?(:sys.get_state(pid).details, {:days, @flip}) && map_size(:sys.get_state(pid).tasks) == 0
    end)

    path = "/api/v2/tokens/#{@flip}/candles?resolution=1m&from="
    get_range = fn offset -> get(build_conn(), path <> to_string(1_798_437_600 + offset)) end
    before_reads = Enum.count(calls(state), &String.ends_with?(&1, "candles"))
    tasks = for i <- 1..20, do: Task.async(fn -> get_range.(i).status end)
    assert Task.await_many(tasks) == List.duplicate(200, 20)
    assert get_range.(30).status == 200
    assert Enum.count(calls(state), &String.ends_with?(&1, "candles")) == before_reads + 1
    for i <- 1..7, do: assert(get_range.(i * 60).status == 200)
    response = get_range.(480)
    assert response.status == 503
    assert get_resp_header(response, "retry-after") == ["60"]
  end

  test "trades are newest first with times from matching blocks only", %{server: pid, stored: stored} do
    ready()
    send(pid, :detail)
    send(pid, :detail)
    eventually(fn -> map_size(:sys.get_state(pid).times) > 0 end)
    path = "/api/v2/tokens/#{String.upcase(@flip)}/trades"
    assert %{"items" => [first, second]} = get(build_conn(), path) |> json_response(200)
    assert first["t"] == nil
    assert second["t"] == @now
    assert second["trader"] == @sid
    assert second["amount"] == "0.1"
    assert second["value_usd"] == "0.000184"
    assert Decimal.equal?(second["price_usd"], Decimal.div(184, 100_000))
    assert %{"items" => [^first]} = get(build_conn(), path <> "?limit=1") |> json_response(200)

    for address <- [stored, "native", @sid] do
      assert %{"items" => []} = get(build_conn(), "/api/v2/tokens/#{address}/trades?limit=100") |> json_response(200)
    end

    assert %{"message" => "Not found"} = get(build_conn(), "/api/v2/tokens/#{@pool}/trades") |> json_response(404)

    for limit <- ["101", "0", "no"] do
      assert get(build_conn(), path <> "?limit=" <> limit).status == 422
    end
  end

  @tag balances: true
  test "the cached largest balances use whole coins and percent of supply", %{server: pid, stored: stored, state: state} do
    ready()
    eventually(fn -> map_size(:sys.get_state(pid).tasks) == 0 end)
    before_reads = calls(state)

    for address <- [String.upcase(@flip), @sid] do
      assert %{"items" => [%{"amount" => "2.5", "share" => "2.5", "name" => nil, "is_contract" => false}]} =
               get(build_conn(), "/api/v2/tokens/#{address}/top-holders?limit=1") |> json_response(200)
    end

    assert %{"items" => [%{"amount" => "2", "share" => nil}]} =
             get(build_conn(), "/api/v2/tokens/native/top-holders") |> json_response(200)

    assert %{"items" => []} = get(build_conn(), "/api/v2/tokens/#{stored}/top-holders") |> json_response(200)
    assert %{"message" => "Not found"} = get(build_conn(), "/api/v2/tokens/#{@pool}/top-holders") |> json_response(404)
    for n <- [0, 51], do: assert(get(build_conn(), "/api/v2/tokens/native/top-holders?limit=#{n}").status == 422)
    assert calls(state) == before_reads
  end

  @tag mode: :unsupported
  test "unknown quote assets do not imply a dollar price", %{server: server} do
    eventually(fn -> Map.has_key?(:sys.get_state(server).pools, @flip) end)
    assert overview(@flip)["price_usd"] == nil
    assert overview(@flip)["price_source"] == nil
    assert %{"items" => []} = get(build_conn(), "/api/v2/tokens/#{@flip}/candles?resolution=1h") |> json_response(200)
  end

  @tag mode: :quiet
  test "the explorer head controls window expiry even when trade count stays unchanged", %{server: server, state: state} do
    ready()
    assert %{"trades_24h" => 0, "volume_24h_usd" => "0", "updated_at" => @now} = overview(@flip)
    insert(:block, number: 124, timestamp: DateTime.from_unix!(@now + 120))
    poll(server, state, :quiet)
    assert overview(@flip)["trades_24h"] == 0
    insert(:block, number: 125, timestamp: DateTime.from_unix!(@now + 121))
    poll(server, state, :quiet)
    assert %{"trades_24h" => nil, "volume_24h_usd" => nil, "updated_at" => time} = overview(@flip)
    assert time == DateTime.to_unix(~U[2026-12-25 00:01:00Z])
  end

  test "a provider pause also prevents range reads while the last price remains", %{server: server, state: state} do
    ready()
    before_price = overview(@flip)["price_usd"]
    poll(server, state, :throttle)
    assert :sys.get_state(server).budget.delay == 140
    calls_before = calls(state)
    response = get(build_conn(), "/api/v2/tokens/#{@flip}/candles?resolution=5m")
    assert response.status == 503
    assert get_resp_header(response, "retry-after") != []
    assert overview(@flip)["price_usd"] == before_price
    assert calls(state) == calls_before
  end

  test "metadata refresh is independent of trade position", %{server: server, state: state} do
    ready()
    for _ <- 1..4, do: send(server, :detail)
    eventually(fn -> overview(@flip)["about"] == "Example" end)
    eventually(fn -> map_size(:sys.get_state(server).tasks) == 0 end)
    poll(server, state, nil)
    assert :sys.get_state(server).queue == []

    for seconds <- [800, 1600, 1800] do
      Agent.update(state, &%{&1 | now: @now + seconds})
      poll(server, state, nil)
    end

    assert :sys.get_state(server).queue == [{:metadata, @flip}]
    assert overview("native")["price_usd"] == nil
  end
end
