defmodule Explorer.Chain.PaxeerX.PoolsTest do
  use Explorer.DataCase
  alias Explorer.Chain.PaxeerX.Pools
  alias Explorer.PagingOptions

  @manager "0x0000000000000000000000000000000000001234"
  @id "0x" <> String.duplicate("11", 32)
  @tx "0x" <> String.duplicate("22", 32)
  setup do
    old = Application.get_env(:indexer, Indexer.Fetcher.PaxeerX.PoolEvents)
    Application.put_env(:indexer, Indexer.Fetcher.PaxeerX.PoolEvents, manager: @manager, disabled?: true)
    on_exit(fn -> Application.put_env(:indexer, Indexer.Fetcher.PaxeerX.PoolEvents, old) end)
    :ok
  end

  defp event(name, index, params \\ %{}) do
    %{pool_id: @id, manager: @manager, event_name: name, log_index: index, transaction_hash: @tx, parameters: params}
  end

  defp store(block, events, rounds \\ []) do
    Explorer.Chain.PaxeerX.Pools.replace_block(block, %{pool_events: events, price_rounds: rounds}, @manager)
  end

  test "imports atomically, repeats safely and pages equal-height events" do
    block = insert(:block, number: 10)
    events = [event("Initialize", 0, %{"tick" => "0"}), event("Swap", 1), event("OracleSwap", 2)]
    assert {:ok, %{pools: 1, pool_events: 3}} = store(block, events)
    assert {:ok, _} = store(block, events)
    assert [%{id: id}] = Pools.list_pools(%PagingOptions{page_size: 2})
    assert to_string(id) == @id
    assert [%{log_index: 2} = last] = Pools.list_events(@id, :swaps, %PagingOptions{page_size: 1})

    assert [%{log_index: 1}] =
             Pools.list_events(@id, :swaps, %PagingOptions{key: {10, 2, last.transaction_hash}, page_size: 1})

    assert {:ok, _} = store(block, [event("Initialize", 0)])
    assert Pools.list_events(@id, :swaps, %PagingOptions{}) == []
  end

  test "hides orphaned pools and events, rescans the replacement block" do
    block = insert(:block, number: 11)
    assert {:ok, _} = store(block, [event("Initialize", 0), event("ModifyLiquidity", 1)])
    assert Pools.unscanned_blocks(11, @manager) == []
    block |> Ecto.Changeset.change(consensus: false) |> Repo.update!()
    assert Pools.get_pool(@id) == nil
    assert Pools.list_events(@id, :liquidity, %PagingOptions{}) == []
    replacement = insert(:block, number: 11)
    assert [pending] = Pools.unscanned_blocks(11, @manager)
    assert pending.hash == replacement.hash
    assert {:error, :non_consensus} = store(block, [])
  end

  test "keeps uint256 aggregates lossless and pages rounds" do
    block = insert(:block, number: 12)

    rounds =
      for n <- 0..2,
          do: %{
            market_id: Decimal.new(18),
            log_index: n,
            transaction_hash: @tx,
            parameters: %{"indexPrice" => Integer.to_string(Integer.pow(2, 255))}
          }

    assert {:ok, _} = store(block, [], rounds)
    assert [r] = Pools.list_rounds(18, %PagingOptions{page_size: 1})
    assert r.log_index == 2
    assert r.parameters["indexPrice"] == Integer.to_string(Integer.pow(2, 255))

    assert [%{log_index: 1}, %{log_index: 0}] =
             Pools.list_rounds(18, %PagingOptions{key: {12, 2, r.transaction_hash}, page_size: 3})
  end

  test "projects active CL liquidity and oracle mode in event order" do
    block = insert(:block, number: 50)

    assert {:ok, _} =
             store(block, [
               event("Initialize", 0, %{"tick" => "0"}),
               event("ModifyLiquidity", 1, %{"tickLower" => "-10", "tickUpper" => "10", "liquidityDelta" => "100"}),
               event("ModifyLiquidity", 2, %{"tickLower" => "10", "tickUpper" => "20", "liquidityDelta" => "900"})
             ])

    assert Pools.get_pool(@id).parameters["liquidity"] == "100"

    assert {:ok, _} =
             store(block, [
               event("OraclePoolInitialized", 0),
               event("OracleSwap", 1, %{"mode" => "0"}),
               event("OracleModeChanged", 2, %{"modeAfter" => "3", "reason" => "10"})
             ])

    assert Pools.get_pool(@id).parameters["mode"] == "3"
  end

  test "pool cursor excludes its boundary and preserves id order" do
    block = insert(:block, number: 51)
    ids = for n <- 1..3, do: "0x" <> String.pad_leading(Integer.to_string(n, 16), 64, "0")
    events = Enum.with_index(ids) |> Enum.map(fn {id, index} -> Map.put(event("Initialize", index), :pool_id, id) end)
    assert {:ok, _} = store(block, events)
    assert [first, second] = Pools.list_pools(%PagingOptions{page_size: 2})
    assert to_string(first.id) == hd(ids)
    assert [third] = Pools.list_pools(%PagingOptions{key: {second.id}, page_size: 2})
    assert to_string(third.id) == List.last(ids)
  end
end
