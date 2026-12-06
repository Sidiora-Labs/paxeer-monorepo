defmodule BlockScoutWeb.API.V2.PaxeerX.FeedRoundsTest do
  use BlockScoutWeb.ConnCase, async: false
  import Mox

  @manager "0x0000000000000000000000000000000000001234"
  @id "0x" <> String.duplicate("11", 32)
  @tx "0x" <> String.duplicate("22", 32)
  setup do
    old = Application.get_env(:indexer, Indexer.Fetcher.PaxeerX.PoolEvents)
    Application.put_env(:indexer, Indexer.Fetcher.PaxeerX.PoolEvents, manager: @manager, disabled?: true)
    on_exit(fn -> Application.put_env(:indexer, Indexer.Fetcher.PaxeerX.PoolEvents, old) end)
    :ok
  end

  setup :verify_on_exit!

  defp store(block, events, rounds \\ []) do
    Explorer.Chain.PaxeerX.Pools.replace_block(block, %{pool_events: events, price_rounds: rounds}, @manager)
  end

  test "serves only the requested market and pages aggregates", %{conn: conn} do
    block = insert(:block, number: 40)

    rounds =
      for n <- 0..2,
          do: %{
            market_id: Decimal.new(18),
            log_index: n,
            transaction_hash: @tx,
            parameters: %{"fresh" => true, "roundSeq" => to_string(n)}
          }

    assert {:ok, _} = store(block, [], rounds)
    path = "/api/v2/paxeer-x/feed/markets/18/rounds"
    first = json_response(get(conn, path, %{"limit" => "2"}), 200)
    assert Enum.map(first["items"], & &1["log_index"]) == [2, 1]
    second = json_response(get(conn, path, first["next_page_params"]), 200)
    assert [%{"market_id" => "18", "log_index" => 0}] = second["items"]
    assert second["next_page_params"] == nil
    assert json_response(get(conn, "/api/v2/paxeer-x/feed/markets/19/rounds"), 200)["items"] == []
    assert json_response(get(conn, path, %{"log_index" => "1"}), 422)
    block |> Ecto.Changeset.change(consensus: false) |> Explorer.Repo.update!()
    assert json_response(get(conn, path), 200)["items"] == []
  end

  test "serves the seven-field aggregate imported from eth_getLogs", %{conn: conn} do
    block = insert(:block, number: 8)
    signature = "PriceAggregated(uint256,uint256,uint256,uint64,uint32,uint32,uint64)"
    hex = fn binary -> "0x" <> Base.encode16(binary, case: :lower) end

    log = %{
      "address" => "0x0000000000000000000000000000000000001020",
      "topics" => [hex.(ExKeccak.hash_256(signature)), hex.(<<18::256>>)],
      "data" => hex.(<<100::256, 101::256, 12::256, 3::256, 4::256, 5::256>>),
      "blockHash" => to_string(block.hash),
      "blockNumber" => "0x8",
      "logIndex" => "0x0",
      "transactionHash" => @tx
    }

    expect(EthereumJSONRPC.Mox, :json_rpc, fn request, _ ->
      assert request.method == "eth_getLogs"
      {:ok, [log]}
    end)

    config = [manager: @manager, json_rpc_named_arguments: [transport: EthereumJSONRPC.Mox, transport_options: []]]
    assert {:ok, %{price_rounds: 1}} = Indexer.Fetcher.PaxeerX.PoolEvents.scan_block(block, config)

    response = json_response(get(conn, "/api/v2/paxeer-x/feed/markets/18/rounds"), 200)

    assert [%{"market_id" => "18", "block_number" => 8, "parameters" => parameters}] = response["items"]

    assert parameters == %{
             "marketId" => "18",
             "indexPrice" => "100",
             "markPrice" => "101",
             "timestampMs" => "12",
             "sources" => "3",
             "dispersionBps" => "4",
             "roundSeq" => "5"
           }

    assert response["next_page_params"] == nil
  end
end
