defmodule BlockScoutWeb.API.V2.RawTraceTest do
  use BlockScoutWeb.ConnCase

  import ExUnit.CaptureLog
  import Mox

  alias Indexer.Fetcher.OnDemand.FirstTrace

  setup :verify_on_exit!

  setup do
    tx = insert(:transaction) |> with_block(status: :ok)
    {:ok, tx: tx, path: "/api/v2/transactions/#{tx.hash}/raw-trace"}
  end

  defp indexing(tx) do
    %{
      code: -32000,
      message: "transaction indexing is in progress",
      data: %{block_number: tx.block_number, transaction_hash: to_string(tx.hash), transaction_index: tx.index}
    }
  end

  test "at 100 blocks the indexing error is temporary", %{conn: conn, tx: tx, path: path} do
    insert(:block, number: tx.block_number + 100)
    expect(EthereumJSONRPC.Mox, :json_rpc, fn _, _ -> {:error, indexing(tx)} end)
    response = get(conn, path)
    assert json_response(response, 503) == %{"message" => "Trace is not ready yet"}
    assert get_resp_header(response, "retry-after") == ["2"]
  end

  test "the same error at 101 blocks is final", %{conn: conn, tx: tx, path: path} do
    insert(:block, number: tx.block_number + 101)
    expect(EthereumJSONRPC.Mox, :json_rpc, fn _, _ -> {:error, indexing(tx)} end)
    response = get(conn, path)
    assert json_response(response, 404) == %{"message" => "Trace is no longer available"}
    assert get_resp_header(response, "retry-after") == []
  end

  test "explicit pruning is final even near the tip", %{conn: conn, path: path} do
    expect(EthereumJSONRPC.Mox, :json_rpc, fn _, _ ->
      {:error, %{"message" => "requested height 1 has been pruned; earliest available height is 3"}}
    end)

    assert json_response(get(conn, path), 404) == %{"message" => "Trace is no longer available"}
  end

  test "unrelated errors with the same code remain errors without logging arguments", %{conn: conn, tx: tx, path: path} do
    frame(tx, 0, [])
    expect(EthereumJSONRPC.Mox, :json_rpc, fn _, _ -> {:error, %{indexing(tx) | message: "invalid trace"}} end)

    log =
      capture_log(fn ->
        assert json_response(get(conn, path), 500) == "Error while raw trace fetching"
      end)

    assert log =~ "Raw trace fetching failed: RPC code -32000"
    refute log =~ to_string(tx.hash)
  end

  test "a node response wins even with stored frames", %{conn: conn, tx: tx, path: path} do
    frame(tx, 0, [])

    trace = %{
      "type" => "CALL",
      "from" => to_string(tx.from_address_hash),
      "gas" => "0xf",
      "gasUsed" => "0x1",
      "input" => "0x"
    }

    expect(EthereumJSONRPC.Mox, :json_rpc, fn _, _ -> {:ok, trace} end)
    assert json_response(get(conn, path), 200) == trace
  end

  test "indexing falls back to nested calls in trace address order", %{conn: conn, tx: tx, path: path} do
    root = frame(tx, 0, [])
    creation = frame(tx, 1, [1], :internal_transaction_create, type: :create2)
    frame(tx, 2, [0], :internal_transaction, call_type_enum: :delegatecall)
    error = insert(:transaction_error, message: "execution reverted")
    frame(tx, 3, [0, 0], :internal_transaction, error_id: error.id, output: nil)
    expect(EthereumJSONRPC.Mox, :json_rpc, fn _, _ -> {:error, indexing(tx)} end)

    response = json_response(get(conn, path), 200)

    assert %{
             "type" => "CALL",
             "gas" => "0x5208",
             "gasUsed" => "0x2a",
             "value" => "0x0",
             "input" => "0x01",
             "output" => "0x02",
             "calls" => [child, created]
           } = response

    assert response["from"] == to_string(root.from_address_hash)
    assert response["to"] == to_string(root.to_address_hash)
    assert %{"type" => "DELEGATECALL", "calls" => [failed]} = child
    assert %{"type" => "CALL", "error" => "execution reverted"} = failed
    refute Map.has_key?(child, "error")
    refute Map.has_key?(failed, "calls")
    assert created["type"] == "CREATE2"
    assert created["input"] == to_string(creation.init)
    assert created["output"] == to_string(creation.created_contract_code)
    assert created["to"] == to_string(creation.created_contract_address_hash)
    refute Map.has_key?(created, "calls")
  end

  test "indexing with a missing parent keeps the retry response", %{conn: conn, tx: tx, path: path} do
    frame(tx, 0, [])
    frame(tx, 1, [0, 0])
    expect(EthereumJSONRPC.Mox, :json_rpc, fn _, _ -> {:error, indexing(tx)} end)
    response = get(conn, path)
    assert json_response(response, 503) == %{"message" => "Trace is not ready yet"}
    assert get_resp_header(response, "retry-after") == ["2"]
  end

  test "pruning with a compacted path does not return a partial tree", %{conn: conn, tx: tx, path: path} do
    frame(tx, 0, [])
    frame(tx, 1, nil)
    expect(EthereumJSONRPC.Mox, :json_rpc, fn _, _ -> {:error, "requested height 1 has been pruned"} end)
    assert json_response(get(conn, path), 404) == %{"message" => "Trace is no longer available"}
  end

  test "pruning falls back to a stored creation and self destruction", %{conn: conn, tx: tx, path: path} do
    frame(tx, 0, [], :internal_transaction_create)

    refund =
      frame(tx, 1, [0], :internal_transaction_selfdestruct,
        to_address: build(:address),
        gas: nil,
        gas_used: nil,
        value: 255
      )

    expect(EthereumJSONRPC.Mox, :json_rpc, fn _, _ -> {:error, [%{message: "requested height 1 has been pruned"}]} end)
    assert %{"type" => "CREATE", "calls" => [child]} = json_response(get(conn, path), 200)
    assert %{"type" => "SELFDESTRUCT", "input" => "0x", "value" => "0xff"} = child
    assert child["to"] == to_string(refund.to_address_hash)
  end

  test "the raw trace event keeps its flat entries", %{tx: tx} do
    root = frame(tx, 0, [])
    frame(tx, 1, [0])
    topic = "transactions:#{tx.hash}"
    BlockScoutWeb.Endpoint.subscribe(topic)
    BlockScoutWeb.Notifier.handle_event({:chain_event, :internal_transactions, :on_demand, [root]})
    assert_receive %Phoenix.Socket.Broadcast{topic: ^topic, event: "raw_trace", payload: %{raw_trace: [parent, child]}}
    assert %{action: %{gas: "0x5208"}, result: %{output: _}, traceAddress: [], subtraces: 1} = parent
    assert child.traceAddress == [0]
  end

  defp frame(tx, index, address, factory \\ :internal_transaction, attrs \\ []) do
    defaults = [
      transaction: tx,
      block_number: tx.block_number,
      block_hash: tx.block_hash,
      transaction_index: tx.index,
      index: index,
      trace_address: address,
      gas: 21_000,
      gas_used: 42,
      value: 0
    ]

    defaults = if factory == :internal_transaction, do: [call_type: :call] ++ defaults, else: defaults
    insert(factory, Keyword.merge(defaults, attrs))
  end

  test "pending transactions have no trace", %{conn: conn} do
    pending = insert(:transaction)
    assert [] = json_response(get(conn, "/api/v2/transactions/#{pending.hash}/raw-trace"), 200)
  end

  test "background first trace errors are safe for structured reasons", %{tx: tx} do
    expect(EthereumJSONRPC.Mox, :json_rpc, fn _, _ -> {:error, [indexing(tx)]} end)

    log =
      capture_log(fn ->
        FirstTrace.fetch_first_trace(tx, %{
          json_rpc_named_arguments: Application.fetch_env!(:explorer, :json_rpc_named_arguments)
        })
      end)

    assert log =~ "Error while fetching first trace for transaction: RPC code -32000"
    refute log =~ to_string(tx.hash)
  end
end
