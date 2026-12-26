defmodule BlockScoutWeb.API.V2.PageReadsTest do
  use BlockScoutWeb.ConnCase, async: false

  import Mock

  alias Ecto.Adapters.SQL.Sandbox
  alias Explorer.Chain.Address.Counters
  alias Explorer.Chain.Cache.Counters.{AddressesCount, AverageBlockTime}
  alias Explorer.Chain.PaxeerX.PriceGate
  alias Explorer.Repo

  @history "/api/v2/paxeer-x/feed/markets/0/updates?block_number=100&index=0"
  @status "/api/v2/main-page/indexing-status"

  test "four history reads fill the default history budget and leave short reads available", %{conn: conn} do
    assert get(conn, @history).status == 200

    with_permits(:history, 4, fn ->
      {elapsed, response} = :timer.tc(fn -> get(conn, @history) end)
      assert response.status == 503
      assert get_resp_header(response, "retry-after") == ["1"]
      assert elapsed < 400_000
      assert get(conn, "/api/v2/paxeer-x/feed/markets").status == 200
    end)

    assert get(conn, @history).status == 200
  end

  test "block lists keep both counts null when submissions are unavailable", %{conn: conn} do
    block = insert(:block)

    with_permits(:reader, 6, fn ->
      for path <- ["/api/v2/blocks", "/api/v2/main-page/blocks"] do
        body = Phoenix.ConnTest.json_response(get(conn, path), 200)
        items = if is_map(body), do: Map.fetch!(body, "items"), else: body

        assert %{"transactions_count" => nil, "price_update_count" => nil} =
                 Enum.find(items, &(&1["height"] == block.number))
      end
    end)
  end

  test "indexing status bounds checkout at 650 ms and answers even on timeout", %{conn: conn} do
    assert get(conn, @status).status == 200
    owner = self()

    with_mock Repo, [:passthrough],
      checkout: fn _callback, opts ->
        send(owner, {:timeout, opts[:timeout]})
        raise DBConnection.ConnectionError, message: "checkout timed out"
      end do
      {elapsed, response} = :timer.tc(fn -> get(conn, @status) end)
      assert_received {:timeout, 650}
      assert Phoenix.ConnTest.json_response(response, 200) == %{}
      assert elapsed < 650_000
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

  # Reserve permits without occupying the shared sandbox connection.
  defp with_permits(kind, count, fun) do
    refs =
      for _ <- 1..count do
        ref = GenServer.call(PriceGate, kind)
        assert is_reference(ref)
        ref
      end

    try do
      fun.()
    after
      Enum.each(refs, &GenServer.cast(PriceGate, {:release, &1}))
    end
  end
end
