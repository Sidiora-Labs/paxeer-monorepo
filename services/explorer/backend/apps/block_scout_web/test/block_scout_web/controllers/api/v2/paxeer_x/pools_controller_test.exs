defmodule BlockScoutWeb.API.V2.PaxeerX.PoolsControllerTest do
  use BlockScoutWeb.ConnCase, async: false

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

  test "serves pool list, detail, swaps and liquidity with cursors", %{conn: conn} do
    block = insert(:block, number: 30)

    assert {:ok, _} =
             store(block, [
               event("Initialize", 0, %{"currency0" => @manager}),
               event("Swap", 1),
               event("OracleSwap", 2),
               event("ModifyLiquidity", 3),
               event("OracleLiquidity", 4)
             ])

    assert [%{"id" => @id}] = json_response(get(conn, "/api/v2/paxeer-x/pools"), 200)["items"]
    assert %{"id" => @id, "class" => "cl"} = json_response(get(conn, "/api/v2/paxeer-x/pools/#{@id}"), 200)

    for route <- ["swaps", "liquidity"] do
      path = "/api/v2/paxeer-x/pools/#{@id}/#{route}"
      first = json_response(get(conn, path, %{"limit" => "1"}), 200)
      assert length(first["items"]) == 1
      assert first["next_page_params"] != nil
      second = json_response(get(conn, path, first["next_page_params"]), 200)
      assert length(second["items"]) == 1
      assert second["next_page_params"] == nil
      refute first["items"] == second["items"]
    end
  end

  test "validates identifiers and incomplete cursors", %{conn: conn} do
    assert json_response(get(conn, "/api/v2/paxeer-x/pools/bad"), 422)
    assert json_response(get(conn, "/api/v2/paxeer-x/pools/#{@id}"), 404)
    assert json_response(get(conn, "/api/v2/paxeer-x/pools/#{@id}/swaps", %{"block_number" => "2"}), 422)
    assert json_response(get(conn, "/api/v2/paxeer-x/pools", %{"limit" => "101"}), 422)
  end
end
