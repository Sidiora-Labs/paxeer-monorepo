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
    expect(EthereumJSONRPC.Mox, :json_rpc, fn _, _ -> {:error, %{indexing(tx) | message: "invalid trace"}} end)

    log =
      capture_log(fn ->
        assert json_response(get(conn, path), 500) == "Error while raw trace fetching"
      end)

    assert log =~ "Raw trace fetching failed: RPC code -32000"
    refute log =~ to_string(tx.hash)
  end

  test "stored frames bypass the node and keep order, paths, quantities and errors", %{conn: conn, tx: tx, path: path} do
    for index <- [1, 0] do
      insert(:internal_transaction,
        transaction: tx,
        block_number: tx.block_number,
        block_hash: tx.block_hash,
        transaction_index: tx.index,
        index: index,
        trace_address: if(index == 0, do: [], else: [0]),
        gas: 21_000,
        value: 0,
        error: if(index == 1, do: "reverted")
      )
    end

    expect(EthereumJSONRPC.Mox, :json_rpc, 0, fn _, _ -> flunk("unexpected node request") end)
    assert [parent, child] = json_response(get(conn, path), 200)
    assert parent["transactionHash"] == to_string(tx.hash)
    assert parent["action"]["gas"] == "0x5208"
    assert parent["action"]["value"] == "0x0"
    assert parent["result"]["output"] == "0x02"
    assert parent["subtraces"] == 1
    assert child["traceAddress"] == [0]
    assert child["error"] == "reverted"
    refute Map.has_key?(child, "result")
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
