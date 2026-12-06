defmodule Indexer.Fetcher.PaxeerX.PoolEventsTest do
  use Explorer.DataCase
  import Mox
  alias Indexer.Fetcher.PaxeerX.PoolEvents
  alias Indexer.Transform.PaxeerXPoolLogs
  alias Explorer.Chain.PaxeerX.Pools
  @manager "0x0000000000000000000000000000000000001234"
  setup :verify_on_exit!

  test "fetches by block hash, persists logs and resumes without rescanning" do
    block = insert(:block, number: 9)
    definition = Enum.find(PaxeerXPoolLogs.definitions(), &(elem(&1, 0) == "Initialize"))

    log = %{
      "address" => @manager,
      "topics" => [PaxeerXPoolLogs.topic(definition), hex(<<1::256>>), hex(<<2::256>>), hex(<<3::256>>)],
      "data" => hex(<<3000::256, 60::256, 0::256, 1::256, 0::256>>),
      "blockHash" => to_string(block.hash),
      "blockNumber" => "0x9",
      "logIndex" => "0x0",
      "transactionHash" => hex(<<4::256>>)
    }

    config = [
      manager: @manager,
      start_block: 9,
      json_rpc_named_arguments: [transport: EthereumJSONRPC.Mox, transport_options: []]
    ]

    expect(EthereumJSONRPC.Mox, :json_rpc, fn request, _ ->
      assert request.method == "eth_getLogs"
      assert [%{blockHash: hash, address: [@manager, _]}] = request.params
      assert hash == to_string(block.hash)
      {:ok, [log]}
    end)

    assert {:ok, 1} = PoolEvents.scan_pending(config)
    assert Pools.unscanned_blocks(9, @manager) == []
    assert {:ok, 0} = PoolEvents.scan_pending(config)
    assert Repo.aggregate(Explorer.Chain.PaxeerX.Pool, :count) == 1
  end

  test "failed RPC does not mark a block scanned" do
    block = insert(:block, number: 8)
    config = [manager: @manager, json_rpc_named_arguments: [transport: EthereumJSONRPC.Mox, transport_options: []]]
    expect(EthereumJSONRPC.Mox, :json_rpc, fn _, _ -> {:error, :unavailable} end)
    assert {:error, :unavailable} = PoolEvents.scan_block(block, config)
    assert [_] = Pools.unscanned_blocks(8, @manager)
  end

  test "imports aggregate logs from the feed precompile and replaces them on rescan" do
    block = insert(:block, number: 8)
    signature = "PriceAggregated(uint256,uint256,uint256,uint64,uint32,uint32,uint64)"

    log = %{
      "address" => PaxeerXPoolLogs.precompile(),
      "topics" => [hex(ExKeccak.hash_256(signature)), hex(<<18::256>>)],
      "data" => hex(<<100::256, 101::256, 12::256, 3::256, 4::256, 5::256>>),
      "blockHash" => to_string(block.hash),
      "blockNumber" => "0x8",
      "logIndex" => "0x0",
      "transactionHash" => hex(<<4::256>>)
    }

    config = [manager: @manager, json_rpc_named_arguments: [transport: EthereumJSONRPC.Mox, transport_options: []]]

    expect(EthereumJSONRPC.Mox, :json_rpc, fn request, _ ->
      assert [%{blockHash: hash, address: [@manager, precompile]}] = request.params
      assert hash == to_string(block.hash)
      assert precompile == PaxeerXPoolLogs.precompile()
      {:ok, [log]}
    end)

    assert {:ok, %{price_rounds: 1}} = PoolEvents.scan_block(block, config)
    assert [round] = Pools.list_rounds(18, %Explorer.PagingOptions{})
    assert round.parameters["roundSeq"] == "5"
    assert round.parameters["dispersionBps"] == "4"
    assert Pools.unscanned_blocks(8, @manager) == []

    expect(EthereumJSONRPC.Mox, :json_rpc, fn _, _ -> {:ok, [log]} end)
    assert {:ok, %{price_rounds: 1}} = PoolEvents.scan_block(block, config)
    assert Repo.aggregate(Explorer.Chain.PaxeerX.PriceRound, :count) == 1
  end

  test "a supervised worker scans on startup and resumes after restart" do
    set_mox_global()
    old = Application.get_env(:indexer, PoolEvents)
    on_exit(fn -> Application.put_env(:indexer, PoolEvents, old) end)

    Application.put_env(:indexer, PoolEvents,
      manager: @manager,
      disabled?: false,
      start_block: 8,
      interval: 60_000,
      json_rpc_named_arguments: [transport: EthereumJSONRPC.Mox, transport_options: []]
    )

    owner = self()
    block = insert(:block, number: 8)

    expect(EthereumJSONRPC.Mox, :json_rpc, fn request, _ ->
      assert [%{blockHash: hash}] = request.params
      assert hash == to_string(block.hash)
      send(owner, :scanned_first_block)
      {:ok, []}
    end)

    worker = start_supervised!(PoolEvents)
    assert_receive :scanned_first_block, 5_000
    :sys.get_state(worker)
    assert Pools.unscanned_blocks(8, @manager) == []
    stop_supervised!(PoolEvents)

    next = insert(:block, number: 9)

    expect(EthereumJSONRPC.Mox, :json_rpc, fn request, _ ->
      assert [%{blockHash: hash}] = request.params
      assert hash == to_string(next.hash)
      send(owner, :scanned_next_block)
      {:ok, []}
    end)

    restarted = start_supervised!(PoolEvents)
    assert restarted != worker
    assert_receive :scanned_next_block, 5_000
    :sys.get_state(restarted)
    assert Pools.unscanned_blocks(8, @manager) == []
  end

  defp hex(binary), do: "0x" <> Base.encode16(binary, case: :lower)
end
