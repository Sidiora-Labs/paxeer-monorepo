defmodule BlockScoutWeb.API.V2.PageReadsTest do
  use BlockScoutWeb.ConnCase, async: false

  import Mock

  alias Ecto.Adapters.SQL.Sandbox
  alias Explorer.Chain.Address.Counters
  alias Explorer.Chain.Cache.Counters.{AddressesCount, AverageBlockTime}
  alias Explorer.Chain.PaxeerX.PriceGate
  alias Explorer.Repo

  @history "/api/v2/paxeer-x/feed/markets/0/updates?block_number=100&index=0"
  @markets "/api/v2/paxeer-x/feed/markets"
  @status "/api/v2/main-page/indexing-status"

  test "four history reads fill the default history budget and leave short reads available", %{conn: conn} do
    assert get(conn, @history).status == 200

    with_histories(fn ->
      {elapsed, response} = :timer.tc(fn -> get(conn, @history) end)
      assert response.status == 503
      assert get_resp_header(response, "retry-after") == ["1"]
      assert elapsed < 400_000

      assert Phoenix.ConnTest.json_response(response, 503) == %{
               "message" => "Price submissions temporarily unavailable"
             }

      assert get(conn, @markets).status == 200
    end)

    assert get(conn, @history).status == 200
  end

  test "a three-second market list succeeds with four histories active", %{conn: conn} do
    with_histories(fn -> assert_slow_read(conn, @markets) end)
  end

  test "an admitted three-second history succeeds", %{conn: conn} do
    assert_slow_read(conn, @history)
  end

  test "sixty simultaneous market lists are all answered", %{conn: conn} do
    owner = self()

    with_mock Repo, [:passthrough],
      all: fn query ->
        send(owner, {:entered, self()})
        assert_receive :continue, 3_000
        :meck.passthrough([query])
      end do
      requests = for _ <- 1..60, do: Task.async(fn -> get(conn, @markets).status end)

      try do
        for request <- requests do
          pid = request.pid
          assert_receive {:entered, ^pid}, 2_000
        end
      after
        for request <- requests, do: send(request.pid, :continue)
      end

      assert Task.await_many(requests, 10_000) == List.duplicate(200, 60)
    end
  end

  test "connection failures are retryable for ordinary and deep reads", %{conn: conn} do
    with_mock Repo, [:passthrough], all: fn _ -> raise DBConnection.ConnectionError, message: "busy" end do
      for path <- [@markets, @history] do
        response = get(conn, path)
        assert response.status == 503
        assert get_resp_header(response, "retry-after") == ["1"]
      end
    end
  end

  @tag :capture_log
  test "a parallel preload losing its connection is retryable", %{conn: conn} do
    previous = Process.info(self(), :trap_exit)

    with_mock Explorer.Chain, [:passthrough],
      indexed_ratio_blocks: fn _ ->
        # Ecto propagates a failed parallel preload by exiting with its reason.
        [{:exit, reason}] =
          Task.async_stream([1], fn _ -> raise DBConnection.ConnectionError, message: "busy" end)
          |> Enum.to_list()

        exit(reason)
      end do
      response = get(conn, @status)
      assert response.status == 503
      assert get_resp_header(response, "retry-after") == ["1"]
      assert Process.info(self(), :trap_exit) == previous
    end
  end

  @tag :capture_log
  test "a connection failure in an address query task remains retryable", %{conn: conn} do
    address = insert(:address)

    with_mock Repo, [:passthrough],
      all: fn
        %Ecto.Query{from: %{source: {"transactions", _}}} ->
          raise DBConnection.ConnectionError, message: "busy"

        query ->
          :meck.passthrough([query])
      end do
      response = get(conn, "/api/v2/addresses/#{address.hash}/transactions")
      assert response.status == 503
      assert get_resp_header(response, "retry-after") == ["1"]

      assert Phoenix.ConnTest.json_response(response, 503) == %{
               "message" => "This data is temporarily unavailable. Try again in a moment."
             }
    end
  end

  test "block lists keep both counts null when submissions are unavailable", %{conn: conn} do
    block = insert(:block)

    with_mock Repo, [:passthrough],
      all: fn
        %Ecto.Query{from: %{source: {"paxeer_x_price_updates", _}}} ->
          raise DBConnection.ConnectionError, message: "busy"

        query ->
          :meck.passthrough([query])
      end do
      for path <- ["/api/v2/blocks", "/api/v2/main-page/blocks"] do
        body = Phoenix.ConnTest.json_response(get(conn, path), 200)
        items = if is_map(body), do: Map.fetch!(body, "items"), else: body

        assert %{"transactions_count" => nil, "price_update_count" => nil} =
                 Enum.find(items, &(&1["height"] == block.number))
      end
    end
  end

  test "indexing status returns progress without a checkout deadline", %{conn: conn} do
    with_mock Repo, [:passthrough], checkout: fn _, _ -> flunk("unexpected checkout") end do
      assert %{"indexed_blocks_ratio" => _} = Phoenix.ConnTest.json_response(get(conn, @status), 200)
    end
  end

  test "a connection failure reading indexing progress is retryable", %{conn: conn} do
    with_mock Explorer.Chain, [:passthrough],
      indexed_ratio_blocks: fn _ -> raise DBConnection.ConnectionError, message: "busy" end do
      response = get(conn, @status)
      assert response.status == 503
      assert get_resp_header(response, "retry-after") == ["1"]
    end
  end

  test "synchronous queries in page requests use the page pool", %{conn: conn} do
    start_supervised!(AddressesCount)
    start_supervised!(AverageBlockTime)
    previous = Application.fetch_env!(:explorer, AverageBlockTime)
    on_exit(fn -> Application.put_env(:explorer, AverageBlockTime, previous) end)
    Application.put_env(:explorer, AverageBlockTime, enabled: true, cache_period: 1_800_000)

    # Give the page pool a sandbox with data invisible to the writer.
    :ok = Sandbox.checkout(Repo.Replica1)
    :ok = Sandbox.mode(Repo.Replica1, {:shared, self()})
    previous_repo = Repo.put_dynamic_repo(Repo.Replica1)

    tx =
      try do
        tx = insert(:transaction, input: "0x") |> with_block()

        # Prime background refreshes within the same sandbox as the address.
        address = Repo.get!(Explorer.Chain.Address, tx.from_address_hash)
        Counters.transactions_count(address)
        Counters.token_transfers_count(address)
        Counters.gas_usage_count(address)
        tx
      after
        Repo.put_dynamic_repo(previous_repo)
      end

    paths = [
      "main-page/indexing-status",
      "addresses/#{tx.from_address_hash}/transactions",
      "main-page/blocks",
      "main-page/transactions",
      "paxeer-x/feed/markets",
      "paxeer-x/feed/markets/0/updates",
      "stats",
      "blocks",
      "transactions",
      "transactions/#{tx.hash}",
      "addresses/#{tx.from_address_hash}/counters"
    ]

    # In tests replica/0 normally aliases the writer. Keep the actual queries and pools.
    with_mock Repo, [:passthrough], replica: fn -> Repo.Replica1 end do
      handler = make_ref()
      events = for repo <- [Repo, Repo.Replica1], do: repo.config()[:telemetry_prefix] ++ [:query]
      :ok = :telemetry.attach_many(handler, events, &__MODULE__.record_query/4, self())
      on_exit(fn -> :telemetry.detach(handler) end)

      for path <- paths do
        assert get(conn, "/api/v2/" <> path).status == 200, path
        queries = drain_queries([])
        assert Repo.Replica1 in queries, "no page query for #{path}"
        refute Repo in queries, "writer query for #{path}"
      end
    end
  end

  def record_query(_, _, metadata, owner) do
    if self() == owner do
      send(owner, {:query, metadata.repo})
    end
  end

  defp drain_queries(acc) do
    receive do
      {:query, repo} -> drain_queries([repo | acc])
    after
      0 -> acc
    end
  end

  # Use a separate pool so the sandbox's owning transaction cannot mask a checkout timeout.
  defp assert_slow_read(conn, path) do
    pool = start_supervised!({Repo, name: nil, pool: DBConnection.ConnectionPool, pool_size: 1})
    previous = Repo.put_dynamic_repo(pool)

    try do
      with_mock Repo, [:passthrough],
        all: fn query ->
          Repo.query!("SELECT pg_sleep(3)")
          Repo.all(query, [])
        end do
        {elapsed, response} = :timer.tc(fn -> get(conn, path) end)
        assert response.status == 200
        assert elapsed >= 3_000_000
      end
    after
      Repo.put_dynamic_repo(previous)
    end
  end

  defp with_histories(fun) do
    refs = for _ <- 1..4, do: GenServer.call(PriceGate, :history)

    try do
      assert Enum.all?(refs, &is_reference/1)
      fun.()
    after
      Enum.each(refs, &GenServer.cast(PriceGate, {:release, &1}))
    end
  end
end
