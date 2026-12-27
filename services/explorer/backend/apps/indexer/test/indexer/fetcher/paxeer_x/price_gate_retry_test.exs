defmodule Indexer.Fetcher.PaxeerX.PriceGateRetryTest do
  use Explorer.DataCase, async: false

  alias Explorer.Chain.PaxeerX.{PriceFeed, PriceFeedScannedBlock, PriceGate}
  alias Indexer.BufferedTask
  alias Indexer.Fetcher.PaxeerX.PriceUpdates

  @fixtures Path.expand("../../../../../explorer/test/support/fixture/paxeer_x/price_feed", __DIR__)

  @tag :capture_log
  test "the work queue retries an interrupted writer and commits the submission and scan marker" do
    block = insert(:block, number: 10)
    server = Bypass.open()
    owner = self()

    for {path, file} <- [{"/block", "block_txs.json"}, {"/block_results", "block_results.json"}] do
      body = File.read!(Path.join(@fixtures, file))

      Bypass.stub(server, "GET", path, fn conn ->
        send(owner, {:request, path})
        Plug.Conn.resp(conn, 200, body)
      end)
    end

    # Keep the market refresh out of the scan.
    clock = PriceUpdates.refresh_clock()
    :atomics.put(clock, 1, System.monotonic_time(:millisecond))

    state = %{
      start_block: block.number,
      cometbft_rpc_urls: ["http://127.0.0.1:#{server.port}"],
      markets_refresh_seconds: 300,
      markets_attempted_at: clock
    }

    supervisor = start_supervised!(Task.Supervisor)

    PriceGate.write(fn ->
      queue =
        start_supervised!(
          {BufferedTask,
           [
             {PriceUpdates,
              state: state,
              poll: false,
              flush_interval: 20,
              max_batch_size: 1,
              max_concurrency: 1,
              task_supervisor: supervisor},
             [name: PriceUpdates]
           ]}
        )

      assert_receive {:request, "/block_results"}, 3_000
      wait_until(fn -> :queue.len(:sys.get_state(PriceGate).writers) == 1 end)
      assert PriceFeed.block_updates(block.number) == []
      refute Repo.get(PriceFeedScannedBlock, block.number)
      :erlang.trace(queue, true, [:receive])
      :ok = Supervisor.terminate_child(Explorer.Supervisor, PriceGate)
      {:ok, _} = Supervisor.restart_child(Explorer.Supervisor, PriceGate)
      assert_receive {:trace, ^queue, :receive, {:buffer, [{10, 1, _, 0}], false}}, 3_000
    end)

    assert_receive {:request, "/block_results"}, 2_000
    wait_until(fn -> Repo.get(PriceFeedScannedBlock, block.number) != nil end)
    assert Repo.get!(PriceFeedScannedBlock, block.number).status == "scanned"
    assert [update] = PriceFeed.block_updates(block.number)
    assert update.block_hash == block.hash
    assert update.observation_count == 18
  end

  defp wait_until(check, attempts \\ 200) do
    cond do
      check.() ->
        :ok

      attempts == 0 ->
        flunk("scan did not reach expected state")

      true ->
        Process.sleep(10)
        wait_until(check, attempts - 1)
    end
  end
end
