Code.require_file("repair_price_feed.exs", __DIR__)

defmodule Explorer.Chain.PaxeerX.PriceFeedTest do
  use Explorer.DataCase

  alias Explorer.Chain.Block
  alias Explorer.Chain.Cache.Counters.LastFetchedCounter

  alias Explorer.Chain.PaxeerX.{
    PriceCounters,
    PriceFeed,
    PriceFeedScannedBlock,
    PriceMarket,
    PriceObservation,
    PriceUpdate
  }

  alias Explorer.PagingOptions
  alias Explorer.PaxeerX.CosmosRest

  @fixtures Path.expand("../../../support/fixture/paxeer_x/price_feed", __DIR__)
  @feeder "0xb97e177fe6e701db2cf85c1ba1307688166318cc"

  test "price_feed_recovery_concurrency uses independent database connections" do
    Explorer.Chain.PaxeerX.Repair2233523.PriceFeedCases.price_feed_concurrent_compaction()
  end

  test "price_feed_recovery_concurrency restarts the production fetcher" do
    Explorer.Chain.PaxeerX.Repair2233523.PriceFeedCases.price_feed_restarted_fetcher()
  end

  setup do
    body = @fixtures |> Path.join("block_txs.json") |> File.read!() |> Jason.decode!()
    results = @fixtures |> Path.join("block_results.json") |> File.read!() |> Jason.decode!()
    raw = body["block"]["data"]["txs"]

    {:ok, submissions} = CosmosRest.decode_block_txs(%{"txs" => body["txs"], "raw" => raw})
    {:ok, [update]} = CosmosRest.decode_price_updates(submissions, results["txs_results"], length(raw))

    %{update: update}
  end

  test "feeder counts exclude forks, cap at 51 and share the tab budget", %{update: update} do
    feeder = build(:address).hash
    other = build(:address).hash
    fork = insert(:block, consensus: false, number: 100)
    block = insert(:block, number: 99)

    assert {:ok, 1} = PriceFeed.replace_block_updates(fork, [%{update | feeder_hash: other}])

    updates = for index <- 1..60, do: %{update | hash: random_hash(), index: index, feeder_hash: feeder}
    assert {:ok, 60} = PriceFeed.replace_block_updates(block, updates)
    assert PriceFeed.feeder_count(other) == 0
    assert PriceFeed.feeder_count(feeder) == 51
    assert PriceFeed.feeder_count(feeder, 7) == 7
    assert PriceCounters.step(30) == :more
    assert PriceFeed.feeder_count(feeder) == 51
    assert PriceCounters.step() == :done
    assert PriceCounters.step() == :done
    assert PriceFeed.feeder_count(feeder) == 60
    assert PriceFeed.feeder_count(other) == 0

    assert {1, _} = Repo.update_all(from(b in Block, where: b.hash == ^block.hash), set: [consensus: false])
    assert PriceFeed.feeder_count(feeder) == 0
    assert {1, _} = Repo.update_all(from(b in Block, where: b.hash == ^block.hash), set: [consensus: true])
    assert PriceFeed.feeder_count(feeder) == 60
    assert {:ok, 1} = PriceFeed.replace_block_updates(block, [%{update | hash: random_hash(), feeder_hash: other}])
    assert PriceFeed.feeder_count(feeder) == 0
    assert PriceFeed.feeder_count(other) == 1
    Repo.delete!(block)
    assert PriceFeed.feeder_count(other) == 0
  end

  test "resuming across a replacement and a reorg counts each submission once", %{update: update} do
    feeder = build(:address).hash
    other = build(:address).hash
    first = insert(:block, number: 801)
    second = insert(:block, number: 802)
    submission = %{update | feeder_hash: feeder}
    assert {:ok, 1} = PriceFeed.replace_block_updates(first, [submission])
    assert {:ok, 1} = PriceFeed.replace_block_updates(second, [%{submission | hash: random_hash()}])
    assert PriceCounters.step(1) == :more
    assert {:ok, 1} = PriceFeed.replace_block_updates(first, [%{submission | feeder_hash: other}])
    Repo.update_all(from(b in Block, where: b.hash == ^second.hash), set: [consensus: false])
    assert PriceCounters.step(1) == :more
    assert PriceCounters.step(1) == :done
    assert PriceFeed.feeder_count(feeder) == 0
    assert PriceFeed.feeder_count(other) == 1
  end

  test "scanned_any? stays true after compaction empties the scanned table", %{update: update} do
    refute PriceFeed.scanned_any?()

    for number <- 10..12 do
      block = insert(:block, number: number)
      assert {:ok, 0} = PriceFeed.replace_block_updates(block, [])
    end

    assert Repo.aggregate(PriceFeedScannedBlock, :count) == 3
    assert PriceFeed.scanned_any?()
    assert PriceFeed.compact_scanned_blocks(10, 2) == 11
    assert Repo.aggregate(PriceFeedScannedBlock, :count) == 1
    assert PriceFeed.compact_scanned_blocks(10, 2) == 12
    assert Repo.aggregate(PriceFeedScannedBlock, :count) == 0
    assert Repo.aggregate(PriceUpdate, :count) == 0
    assert PriceFeed.scanned_through(10) == 12
    assert PriceFeed.scanned_any?()

    assert LastFetchedCounter.delete("paxeer_x_price_feed_scanned_through_10")
    refute PriceFeed.scanned_any?()

    block = insert(:block, number: 13)
    assert {:ok, 1} = PriceFeed.replace_block_updates(block, [update])
    assert PriceFeed.compact_scanned_blocks(13, 2) == 13
    assert LastFetchedCounter.delete("paxeer_x_price_feed_scanned_through_13")
    assert Repo.aggregate(PriceFeedScannedBlock, :count) == 0
    assert Repo.aggregate(PriceUpdate, :count) == 1
    assert PriceFeed.scanned_any?()
  end

  test "mark_unscannable never downgrades a scanned height", %{update: update} do
    scanned = insert(:block, number: 30)
    unavailable = insert(:block, number: 31)
    error = "{:unreachable, \"node\"}"
    pruned_error = "{:height_unavailable, \"node\"}"

    assert {:ok, 1} = PriceFeed.replace_block_updates(scanned, [update])
    assert %PriceFeedScannedBlock{status: "scanned", error: nil} = Repo.get(PriceFeedScannedBlock, scanned.number)

    assert :ok = PriceFeed.mark_unscannable(scanned.number, "failed", error)
    assert %PriceFeedScannedBlock{status: "scanned", error: nil} = Repo.get(PriceFeedScannedBlock, scanned.number)

    assert :ok = PriceFeed.mark_unscannable(scanned.number, "unavailable", pruned_error)
    assert %PriceFeedScannedBlock{status: "scanned", error: nil} = Repo.get(PriceFeedScannedBlock, scanned.number)

    assert :ok = PriceFeed.mark_unscannable(unavailable.number, "unavailable", pruned_error)

    assert %PriceFeedScannedBlock{status: "unavailable", error: ^pruned_error} =
             Repo.get(PriceFeedScannedBlock, unavailable.number)

    assert :ok = PriceFeed.mark_unscannable(unavailable.number, "failed", error)

    assert %PriceFeedScannedBlock{status: "failed", error: ^error} =
             Repo.get(PriceFeedScannedBlock, unavailable.number)

    assert :ok = PriceFeed.mark_unscannable(unavailable.number, "unavailable", pruned_error)
    assert {:ok, 0} = PriceFeed.replace_block_updates(unavailable, [])
    assert %PriceFeedScannedBlock{status: "scanned", error: nil} = Repo.get(PriceFeedScannedBlock, unavailable.number)
  end

  describe "replace_block_updates/2" do
    test "stores the recorded submission with its observations and marks the height scanned", %{update: update} do
      block = insert(:block)

      assert {:ok, 1} = PriceFeed.replace_block_updates(block, [update])

      assert [%PriceUpdate{} = stored] = PriceFeed.block_updates(block.number)
      assert to_string(stored.hash) == update.hash
      assert to_string(stored.feeder_hash) == @feeder
      assert stored.feeder_bech32 == "pax1h9lpwllxuuqakt8ctsd6zvrk3qtxxxxvyfs9jc"
      assert stored.block_hash == block.hash
      assert stored.status == 1
      assert stored.observation_count == 18
      assert Decimal.equal?(stored.gas_wanted, 200_000)
      assert stored.timestamp == block.timestamp
      assert length(stored.observations) == 18

      assert %PriceObservation{market_id: 0, sequence: 63_784, source_timestamp_ms: 1_792_636_042_680} =
               first = hd(stored.observations)

      assert Decimal.equal?(first.index_price, Decimal.new("82830900000000000000000"))
      assert first.block_number == block.number
      assert Repo.get(PriceFeedScannedBlock, block.number)
    end

    test "rescanning a height replaces what it held", %{update: update} do
      block = insert(:block)
      {:ok, 1} = PriceFeed.replace_block_updates(block, [update])

      assert {:ok, 0} = PriceFeed.replace_block_updates(block, [])
      assert PriceFeed.block_updates(block.number) == []
      assert Repo.aggregate(PriceObservation, :count) == 0
      assert Repo.aggregate(PriceFeedScannedBlock, :count) == 1
    end

    test "deleting the block removes its submissions and observations", %{update: update} do
      block = insert(:block)
      {:ok, 1} = PriceFeed.replace_block_updates(block, [update])

      Repo.delete_all(from(b in Block, where: b.hash == ^block.hash))

      assert Repo.aggregate(PriceUpdate, :count) == 0
      assert Repo.aggregate(PriceObservation, :count) == 0
    end
  end

  describe "transaction counts" do
    test "an existing total moves only by the block's submission difference", %{update: update} do
      block = insert(:block)
      second = %{update | hash: random_hash(), index: update.index + 1}
      assert {:ok, 1} = PriceFeed.replace_block_updates(block, [update])
      assert {:ok, _} = LastFetchedCounter.upsert(%{counter_type: "paxeer_x_price_update_total", value: 100})

      assert {:ok, 2} = PriceFeed.replace_block_updates(block, [update, second])
      assert Repo.aggregate(PriceUpdate, :count) == 2
      assert PriceFeed.total_update_count() == 101

      assert {:ok, 2} = PriceFeed.replace_block_updates(block, [update, second])
      assert PriceFeed.total_update_count() == 101

      assert {:ok, 0} = PriceFeed.replace_block_updates(block, [])
      assert Repo.aggregate(PriceUpdate, :count) == 0
      assert PriceFeed.total_update_count() == 99
    end

    test "a missing total is initialized from all stored submissions after replacement", %{update: update} do
      previous = insert(:block)
      block = insert(:block)
      second = %{update | hash: random_hash(), index: update.index + 1}
      assert {:ok, 2} = PriceFeed.replace_block_updates(previous, [update, second])
      assert {:ok, 1} = PriceFeed.replace_block_updates(block, [%{update | hash: random_hash()}])
      assert LastFetchedCounter.delete("paxeer_x_price_update_total")
      assert LastFetchedCounter.get("paxeer_x_price_update_total", nullable: true) == nil

      assert {:ok, 0} = PriceFeed.replace_block_updates(block, [])
      assert Repo.aggregate(PriceUpdate, :count) == 2
      assert Decimal.equal?(LastFetchedCounter.get("paxeer_x_price_update_total"), 2)
      assert PriceFeed.total_update_count() == 2
    end

    test "storing with an existing total issues one counter update and no submission count", %{update: update} do
      block = insert(:block)
      assert {:ok, _} = LastFetchedCounter.upsert(%{counter_type: "paxeer_x_price_update_total", value: 100})
      reference = make_ref()

      :ok =
        :telemetry.attach(
          reference,
          [:explorer, :repo, :query],
          &__MODULE__.observe_store_query/4,
          {self(), reference}
        )

      try do
        assert {:ok, 1} = PriceFeed.replace_block_updates(block, [update])
      after
        :telemetry.detach(reference)
      end

      queries = store_queries(reference)
      assert Enum.any?(queries, &String.contains?(&1, ~s(INSERT INTO "paxeer_x_price_updates")))
      counter_queries = Enum.filter(queries, &String.contains?(&1, ~s("last_fetched_counters")))
      assert [counter_update] = counter_queries
      assert String.starts_with?(counter_update, ~s(UPDATE "last_fetched_counters"))

      refute Enum.any?(queries, fn query ->
               String.contains?(query, "paxeer_x_price_updates") and Regex.match?(~r/\bcount\s*\(/i, query)
             end)

      assert PriceFeed.total_update_count() == 101
    end

    test "concurrent stores initialize one total with both submission differences", %{update: update} do
      {:ok, coordinator} = Repo.start_link(name: nil, pool: DBConnection.ConnectionPool, pool_size: 1)
      previous_repo = Repo.put_dynamic_repo(coordinator)
      reference = make_ref()
      parent = self()
      miner = insert(:address)
      blocks = for number <- 6_350_001..6_350_003, do: insert(:block, number: number, miner: miner)
      [previous, first, second] = blocks
      block_hashes = Enum.map(blocks, & &1.hash)
      block_numbers = Enum.map(blocks, & &1.number)

      try do
        assert {:ok, 1} = PriceFeed.replace_block_updates(previous, [update])
        assert LastFetchedCounter.delete("paxeer_x_price_update_total")

        workers =
          for {block, count} <- [{first, 1}, {second, 2}] do
            Task.async(fn ->
              {:ok, connection} = Repo.start_link(name: nil, pool: DBConnection.ConnectionPool, pool_size: 1)
              Repo.put_dynamic_repo(connection)

              try do
                %{rows: [[backend]]} = Repo.query!("SELECT pg_backend_pid()")
                send(parent, {:counter_connection, reference, self(), backend})

                receive do
                  {:store, ^reference} -> :ok
                after
                  10_000 -> flunk("submission store was not released")
                end

                updates = for index <- 1..count, do: %{update | hash: random_hash(), index: index}
                assert {:ok, ^count} = PriceFeed.replace_block_updates(block, updates)
              after
                Supervisor.stop(connection)
              end
            end)
          end

        worker_pids = Enum.map(workers, & &1.pid)

        :ok =
          :telemetry.attach(
            reference,
            [:explorer, :repo, :query],
            &__MODULE__.observe_counter_seed/4,
            {parent, reference, worker_pids}
          )

        try do
          backends =
            for worker <- workers do
              pid = worker.pid
              assert_receive {:counter_connection, ^reference, ^pid, backend}, 5_000
              send(pid, {:store, reference})
              backend
            end

          assert length(Enum.uniq(backends)) == 2

          # The stores take turns, so only the first one counts. The second finds its total.
          assert_receive {:counter_seed, ^reference, first_pid}, 5_000
          assert first_pid in worker_pids
          refute_receive {:counter_seed, ^reference, _}, 500

          send(first_pid, {:continue_counter_seed, reference})
          Enum.each(workers, &Task.await(&1, 10_000))
          refute_received {:counter_seed, ^reference, _}
        after
          Enum.each(workers, &Task.shutdown(&1, :brutal_kill))
          :telemetry.detach(reference)
        end

        assert Repo.aggregate(PriceUpdate, :count) == 4
        assert PriceFeed.total_update_count() == 4

        assert [counter] =
                 Repo.all(
                   from(counter in LastFetchedCounter, where: counter.counter_type == "paxeer_x_price_update_total")
                 )

        assert Decimal.equal?(counter.value, 4)
      after
        Repo.delete_all(from(block in Block, where: block.hash in ^block_hashes))
        Repo.delete_all(from(scanned in PriceFeedScannedBlock, where: scanned.block_number in ^block_numbers))
        LastFetchedCounter.delete("paxeer_x_price_update_total")
        Repo.delete!(miner)
        Repo.put_dynamic_repo(previous_repo)
        Supervisor.stop(coordinator)
      end
    end

    test "the day count includes consensus submissions within 24 hours regardless of execution status", %{
      update: update
    } do
      assert PriceFeed.update_count_24h() == 0
      now = DateTime.utc_now()

      recent = insert(:block, number: 40, timestamp: DateTime.add(now, -23 * 3600, :second))
      old = insert(:block, number: 41, timestamp: DateTime.add(now, -25 * 3600, :second))
      fork = insert(:block, number: 42, consensus: false, timestamp: DateTime.add(now, -3600, :second))
      failed = %{update | hash: random_hash(), index: update.index + 1, status: 0}

      assert {:ok, 2} = PriceFeed.replace_block_updates(recent, [update, failed])
      assert {:ok, 1} = PriceFeed.replace_block_updates(old, [%{update | hash: random_hash()}])
      assert {:ok, 1} = PriceFeed.replace_block_updates(fork, [%{update | hash: random_hash()}])

      PriceFeed.refresh_update_count_24h()
      assert PriceFeed.update_count_24h() == 2
      assert PriceFeed.total_update_count() == 4

      assert {1, _} = Repo.update_all(from(b in Block, where: b.hash == ^recent.hash), set: [consensus: false])
      assert PriceFeed.update_count_24h() == 2
      PriceFeed.refresh_update_count_24h()
      assert PriceFeed.update_count_24h() == 0
    end

    test "each block's submissions count and the total survives rescans and retention", %{update: update} do
      second = %{update | hash: random_hash(), index: update.index + 1}
      third = %{update | hash: random_hash()}
      block_a = insert(:block, number: 40, timestamp: ~U[2020-01-01 00:00:00Z])
      block_b = insert(:block, number: 41, timestamp: ~U[2020-01-01 00:00:05Z])
      empty = insert(:block, number: 42, timestamp: ~U[2020-01-01 00:00:10Z])

      assert PriceFeed.total_update_count() == 0
      assert PriceFeed.block_update_counts([]) == %{}

      assert {:ok, 2} = PriceFeed.replace_block_updates(block_a, [update, second])
      assert {:ok, 1} = PriceFeed.replace_block_updates(block_b, [third])
      assert {:ok, 0} = PriceFeed.replace_block_updates(empty, [])

      assert PriceFeed.block_update_counts([block_a.hash, block_b.hash, empty.hash]) ==
               %{block_a.hash => 2, block_b.hash => 1}

      assert PriceFeed.block_update_count(empty.hash) == 0
      assert PriceFeed.total_update_count() == 3

      assert {:ok, 1} = PriceFeed.replace_block_updates(block_a, [update])
      assert PriceFeed.block_update_counts([block_a.hash]) == %{block_a.hash => 1}
      assert PriceFeed.total_update_count() == 2

      assert PriceFeed.delete_expired_updates(1, 10) == 1
      assert Repo.aggregate(PriceUpdate, :count) == 1
      assert PriceFeed.total_update_count() == 2

      assert LastFetchedCounter.delete("paxeer_x_price_update_total")
      assert PriceFeed.total_update_count() == 1

      assert {:ok, 1} = PriceFeed.replace_block_updates(empty, [%{update | hash: random_hash()}])
      assert PriceFeed.total_update_count() == 2
      assert PriceFeed.block_update_counts([empty.hash]) == %{empty.hash => 1}
    end
  end

  describe "stored day count" do
    test "calls within the period reuse the count across processes", %{update: update} do
      block = insert(:block, timestamp: DateTime.utc_now())
      assert PriceFeed.update_count_24h() == 0
      assert {:ok, 1} = PriceFeed.replace_block_updates(block, [update])
      assert PriceFeed.update_count_24h() == 0
      assert Task.async(fn -> PriceFeed.update_count_24h() end) |> Task.await() == 0
    end

    test "background refresh includes newly stored submissions", %{update: update} do
      block = insert(:block, timestamp: DateTime.utc_now())
      assert PriceFeed.update_count_24h() == 0
      assert {:ok, 1} = PriceFeed.replace_block_updates(block, [update])
      assert {:ok, _} = PriceFeed.refresh_update_count_24h()
      assert PriceFeed.update_count_24h() == 1
    end

    test "concurrent calls never run the aggregate", %{update: update} do
      block = insert(:block, timestamp: DateTime.utc_now())
      assert {:ok, 1} = PriceFeed.replace_block_updates(block, [update])
      reference = make_ref()

      :ok =
        :telemetry.attach(
          reference,
          [:explorer, :repo, :query],
          &__MODULE__.observe_day_count_query/4,
          {self(), reference}
        )

      try do
        PriceFeed.refresh_update_count_24h()
        results = 1..8 |> Task.async_stream(fn _ -> PriceFeed.update_count_24h() end) |> Enum.to_list()
        assert results == List.duplicate({:ok, 1}, 8)
        assert_receive {:day_count_query, ^reference}
        refute_received {:day_count_query, ^reference}
      after
        :telemetry.detach(reference)
      end
    end

    test "worker refreshes on start and expiry and a restart keeps the previous value", %{update: update} do
      config = Application.fetch_env!(:explorer, PriceFeed)
      on_exit(fn -> Application.put_env(:explorer, PriceFeed, config) end)
      Application.put_env(:explorer, PriceFeed, update_count_24h_cache_period: 50)
      block = insert(:block, timestamp: DateTime.utc_now())
      assert {:ok, 1} = PriceFeed.replace_block_updates(block, [update])
      worker = start_supervised!({PriceCounters, :daily})
      assert :daily = :sys.get_state(worker)
      assert PriceFeed.update_count_24h() == 1
      stop_supervised!({PriceCounters, :daily})
      assert {:ok, 0} = PriceFeed.replace_block_updates(block, [])
      assert PriceFeed.update_count_24h() == 1
      restarted = start_supervised!({PriceCounters, :daily})
      assert :daily = :sys.get_state(restarted)
      assert PriceFeed.update_count_24h() == 0
      assert {:ok, 1} = PriceFeed.replace_block_updates(block, [update])

      assert Enum.any?(1..100, fn _ ->
               Process.sleep(10)
               PriceFeed.update_count_24h() == 1
             end)
    end
  end

  defp random_hash, do: "0x" <> Base.encode16(:crypto.strong_rand_bytes(32), case: :lower)

  def observe_day_count_query(_event, _measurements, metadata, {owner, reference}) do
    if String.contains?(metadata.query, "paxeer_x_price_updates") and Regex.match?(~r/\bcount\s*\(/i, metadata.query) do
      send(owner, {:day_count_query, reference})
    end
  end

  def observe_store_query(_event, _measurements, metadata, {owner, reference}) do
    if self() == owner, do: send(owner, {:store_query, reference, metadata.query})
  end

  def observe_counter_seed(_event, _measurements, metadata, {owner, reference, workers}) do
    if self() in workers and String.contains?(metadata.query, "paxeer_x_price_updates") and
         Regex.match?(~r/\bcount\s*\(/i, metadata.query) do
      send(owner, {:counter_seed, reference, self()})

      receive do
        {:continue_counter_seed, ^reference} -> :ok
      after
        10_000 -> raise "counter initialization was not released"
      end
    end
  end

  defp store_queries(reference) do
    receive do
      {:store_query, ^reference, query} -> [query | store_queries(reference)]
    after
      0 -> []
    end
  end

  describe "reads" do
    test "latest_per_market and market_updates skip failed submissions and refused observations", %{update: update} do
      [older, newer] = Enum.map([10, 11], &insert(:block, number: &1))
      observation = hd(update.observations)
      accepted = %{update | observations: [observation]}

      refused = %{
        update
        | hash: "0x" <> String.duplicate("ab", 32),
          index: 0,
          observations: [%{observation | accepted: false, index_price: observation.index_price + 1}]
      }

      failed = %{
        update
        | hash: "0x" <> String.duplicate("cd", 32),
          index: 1,
          status: 0,
          observations: [%{observation | accepted: true, index_price: observation.index_price + 2}]
      }

      assert {:ok, 1} = PriceFeed.replace_block_updates(older, [accepted])
      assert {:ok, 2} = PriceFeed.replace_block_updates(newer, [refused, failed])
      assert 1 == PriceFeed.upsert_markets([%{market_id: 0, symbol: "BTC", chainflow_symbol: "BTC"}])

      assert [{%PriceMarket{market_id: 0}, %PriceObservation{block_number: 10, accepted: true} = latest}] =
               PriceFeed.latest_per_market()

      assert to_string(latest.update_hash) == accepted.hash
      assert latest.update.status == 1
      assert Decimal.equal?(latest.index_price, observation.index_price)

      assert [%PriceObservation{block_number: 10, accepted: true} = historical] =
               PriceFeed.market_updates(0, %PagingOptions{page_size: 10})

      assert historical.update_hash == latest.update_hash
      assert historical.update.status == 1
      assert Decimal.equal?(historical.index_price, observation.index_price)

      assert [%{status: 0}, %{status: 1}, %{status: 1}] = PriceFeed.list_updates(%PagingOptions{page_size: 10})

      assert %PriceUpdate{status: 1, observations: [%PriceObservation{accepted: false}]} =
               PriceFeed.update_by_hash(refused.hash)

      assert %PriceUpdate{status: 0, observations: [%PriceObservation{accepted: true}]} =
               PriceFeed.update_by_hash(failed.hash)
    end

    test "hide submissions of non-consensus blocks", %{update: update} do
      block = insert(:block, consensus: false)
      {:ok, 1} = PriceFeed.replace_block_updates(block, [update])

      assert PriceFeed.list_updates(%PagingOptions{page_size: 10}) == []
      assert PriceFeed.update_by_hash(update.hash) == nil
    end

    test "page newest first and filter by feeder and market", %{update: update} do
      [older, newer] = Enum.map([10, 11], &insert(:block, number: &1))
      second_hash = "0x" <> String.duplicate("ab", 32)

      {:ok, 1} = PriceFeed.replace_block_updates(older, [update])

      {:ok, 1} =
        PriceFeed.replace_block_updates(newer, [
          %{update | hash: second_hash, observations: [hd(update.observations)]}
        ])

      assert [first, second] = PriceFeed.list_updates(%PagingOptions{page_size: 10})
      assert {first.block_number, second.block_number} == {11, 10}

      assert [only] = PriceFeed.list_updates(%PagingOptions{page_size: 10, key: {11, 0}})
      assert only.block_number == 10

      assert [_, _] = PriceFeed.list_updates(%PagingOptions{page_size: 10}, feeder: cast_address(@feeder))
      assert [] = PriceFeed.list_updates(%PagingOptions{page_size: 10}, feeder: cast_address(String.duplicate("0", 40)))
      assert [%{block_number: 10}] = PriceFeed.list_updates(%PagingOptions{page_size: 10}, market_id: 17)

      assert [%{block_number: 11}, %{block_number: 10}] = PriceFeed.market_updates(0, %PagingOptions{page_size: 10})
      assert [%{block_number: 10}] = PriceFeed.market_updates(0, %PagingOptions{page_size: 10, key: {11, 0}})

      assert %PriceUpdate{block_number: 11} = PriceFeed.update_by_hash(second_hash)
      assert PriceFeed.update_by_hash("not a hash") == nil
      assert [%{block_number: 11}, %{block_number: 10}] = PriceFeed.updates_in_blocks([10, 11])
    end

    test "latest_per_market pairs every market with its newest observation", %{update: update} do
      [older, newer] = Enum.map([20, 21], &insert(:block, number: &1))
      {:ok, 1} = PriceFeed.replace_block_updates(older, [update])

      {:ok, 1} =
        PriceFeed.replace_block_updates(newer, [
          %{update | hash: "0x" <> String.duplicate("cd", 32), observations: [hd(update.observations)]}
        ])

      assert 3 ==
               PriceFeed.upsert_markets([
                 %{market_id: 0, symbol: "BTC", chainflow_symbol: "BTC"},
                 %{market_id: 17, symbol: "BNB", chainflow_symbol: "BNB"},
                 %{market_id: 18, symbol: "NEW", chainflow_symbol: "NEW"}
               ])

      assert [
               {%PriceMarket{market_id: 0}, %PriceObservation{block_number: 21, update: %PriceUpdate{}}},
               {%PriceMarket{market_id: 17}, %PriceObservation{block_number: 20}},
               {%PriceMarket{market_id: 18}, nil}
             ] = PriceFeed.latest_per_market()

      assert %DateTime{} = PriceFeed.markets_refreshed_at()
      assert PriceFeed.unknown_market_ids([0, 1, 17, 1]) == [1]
    end
  end

  describe "query shape" do
    test "latest_per_market reads each market's newest observations through the market index" do
      plan = explain(PriceFeed.latest_per_market_query())

      assert plan =~
               ~r/Index Scan using "?paxeer_x_price_observations_market_id_block_number\w*"? on paxeer_x_price_observations/

      assert plan =~ ~r/Index Cond: \(market_id = \w+\.market_id\)/
      assert plan =~ "Limit"
      assert length(Regex.scan(~r/on paxeer_x_price_observations/, plan)) == 1
      refute plan =~ "Seq Scan on paxeer_x_price_observations"
    end

    test "market_updates pages by a range on the market index" do
      plan = explain(PriceFeed.market_updates_query(0, %PagingOptions{page_size: 10, key: {11, 0}}))

      assert plan =~
               ~r/Index Scan using "?paxeer_x_price_observations_market_id_block_number\w*"? on paxeer_x_price_observations/

      assert plan =~ ~r/Index Cond: \(\(market_id = 0\) AND \(block_number <= '?11'?(::bigint)?\)\)/
      refute plan =~ "Seq Scan on paxeer_x_price_observations"
    end

    test "list_updates walks the block and index order and ranges deep pages on it", %{update: update} do
      seed_list_updates(update)

      %{rows: [[index_definition]]} =
        Repo.query!(
          "SELECT indexdef FROM pg_indexes WHERE tablename = 'paxeer_x_price_updates' AND indexname = $1",
          ["paxeer_x_price_updates_block_number_DESC_index_DESC_index"]
        )

      assert index_definition =~ "(block_number DESC, index DESC)"

      for paging <- [%PagingOptions{page_size: 50}, %PagingOptions{page_size: 50, key: {11, 2}}] do
        plan = Ecto.Adapters.SQL.explain(Repo, :all, PriceFeed.list_updates_query(paging))

        assert plan =~ ~r/Index Scan using "?paxeer_x_price_updates_block_number_DESC_index_DESC_index"?/
        refute plan =~ "Seq Scan on paxeer_x_price_updates"
        refute plan =~ "Sort Key"
      end

      plan =
        Ecto.Adapters.SQL.explain(Repo, :all, PriceFeed.list_updates_query(%PagingOptions{page_size: 50, key: {11, 2}}))

      assert plan =~ ~r/Index Cond: \(block_number <= '?11'?(::bigint)?\)/
    end

    test "list_updates of one market walks the block and index order without sorting", %{update: update} do
      seed_list_updates(update)

      for paging <- [%PagingOptions{page_size: 50}, %PagingOptions{page_size: 50, key: {11, 2}}] do
        plan = Ecto.Adapters.SQL.explain(Repo, :all, PriceFeed.list_updates_query(paging, market_id: 0))

        assert plan =~ ~r/Index Scan using "?paxeer_x_price_updates_block_number_DESC_index_DESC_index"?/
        refute plan =~ "Seq Scan on paxeer_x_price_updates"
        refute plan =~ "Sort Key"
      end
    end

    test "list_updates of one feeder reads the feeder index in page order" do
      Repo.query!("SET LOCAL enable_hashjoin = off")
      Repo.query!("SET LOCAL enable_sort = off")

      plan =
        explain(
          PriceFeed.list_updates_query(%PagingOptions{page_size: 50, key: {11, 2}}, feeder: cast_address(@feeder))
        )

      assert plan =~ ~r/Index Scan using "?paxeer_x_price_updates_feeder_hash_block_number_DESC_index_DESC"?/

      assert plan =~
               ~r/Index Cond: \(\(feeder_hash = '\\x[0-9a-f]{40}'::bytea\) AND \(block_number <= '?11'?(::bigint)?\)\)/

      refute plan =~ "Sort Key"
    end

    test "update_by_hash, updates_in_blocks and block_update_count read one index each" do
      {:ok, hash} = Explorer.Chain.Hash.Full.cast("0x" <> String.duplicate("ab", 32))

      assert explain(PriceFeed.update_by_hash_query(hash)) =~
               ~r/Index Scan using paxeer_x_price_updates_pkey on paxeer_x_price_updates/

      plan = explain(PriceFeed.updates_in_blocks_query([11]))
      assert plan =~ ~r/Index Scan using "?paxeer_x_price_updates_block_number_DESC_index_DESC_index"?/
      assert plan =~ ~r/Index Cond: \(block_number = ANY/

      assert explain(PriceFeed.block_update_count_query(hash)) =~
               ~r/Index (Only )?Scan using paxeer_x_price_updates_block_hash_index on paxeer_x_price_updates/
    end

    test "catch-up and compaction range over the scanned key from the watermark" do
      plan = explain(PriceFeed.unscanned_block_numbers_query(100))
      assert plan =~ ~r/Index Cond: \(number >= '?100'?(::bigint)?\)/
      assert plan =~ ~r/Index (Only )?Scan using paxeer_x_price_feed_scanned_blocks_pkey/
      refute plan =~ "Seq Scan"

      plan = explain(PriceFeed.contiguous_scanned_query(100, 10_000))
      assert plan =~ ~r/Index (Only )?Scan using paxeer_x_price_feed_scanned_blocks_pkey/
      assert plan =~ ~r/Index Cond: \(block_number > '?100'?(::bigint)?\)/
      assert plan =~ "Limit"
    end

    test "retention reads the oldest submissions from the block and index order" do
      plan = explain(PriceFeed.oldest_updates_query(1_000))
      assert plan =~ ~r/Index Scan Backward using "?paxeer_x_price_updates_block_number_DESC_index_DESC_index"?/
      assert plan =~ "Limit"
      refute plan =~ "Sort Key"
    end

    test "latest_per_market picks the newest block and the higher index within it on a seeded history", %{
      update: update
    } do
      observation = hd(update.observations)

      for number <- 1..40 do
        block = insert(:block, number: number)

        updates =
          for index <- 0..1 do
            %{
              update
              | hash: "0x" <> String.pad_leading(Integer.to_string(number * 2 + index, 16), 64, "0"),
                index: index,
                observations: [%{observation | sequence: number * 2 + index}]
            }
          end

        {:ok, 2} = PriceFeed.replace_block_updates(block, updates)
      end

      Repo.update_all(from(b in Block, where: b.number == 40), set: [consensus: false])
      PriceFeed.upsert_markets([%{market_id: 0, symbol: "BTC", chainflow_symbol: "BTC"}])

      assert [{%PriceMarket{market_id: 0}, %PriceObservation{block_number: 39, sequence: 79, update: %{index: 1}}}] =
               PriceFeed.latest_per_market()

      assert [%{block_number: 38, update: %{index: 1}}, %{block_number: 38, update: %{index: 0}}] =
               PriceFeed.market_updates(0, %PagingOptions{page_size: 2, key: {39, 0}})
    end
  end

  describe "scanned watermark" do
    test "compaction deletes scanned rows re-inserted at or below the watermark" do
      blocks = Map.new(10..16, &{&1, insert(:block, number: &1)})

      for number <- 10..14 do
        assert {:ok, 0} = PriceFeed.replace_block_updates(blocks[number], [])
      end

      assert PriceFeed.compact_scanned_blocks(10, 100) == 14
      assert PriceFeed.scanned_through(10) == 14

      assert {:ok, 0} = PriceFeed.replace_block_updates(blocks[10], [])
      assert {:ok, 0} = PriceFeed.replace_block_updates(blocks[14], [])
      assert :ok = PriceFeed.mark_unscannable(11, "failed", "scan failed")
      assert :ok = PriceFeed.mark_unscannable(12, "unavailable", "height unavailable")
      assert {:ok, 0} = PriceFeed.replace_block_updates(blocks[16], [])
      assert Repo.get!(PriceFeedScannedBlock, 10).status == "scanned"
      assert Repo.get!(PriceFeedScannedBlock, 14).status == "scanned"

      assert PriceFeed.compact_scanned_blocks(10, 100) == 14
      refute Repo.exists?(from(s in PriceFeedScannedBlock, where: s.status == "scanned" and s.block_number <= 14))
      assert Repo.get!(PriceFeedScannedBlock, 11).status == "failed"
      assert Repo.get!(PriceFeedScannedBlock, 12).status == "unavailable"
      assert Repo.get!(PriceFeedScannedBlock, 16).status == "scanned"

      assert {:ok, 0} = PriceFeed.replace_block_updates(blocks[10], [])
      assert {:ok, 0} = PriceFeed.replace_block_updates(blocks[14], [])
      assert {:ok, 0} = PriceFeed.replace_block_updates(blocks[15], [])

      assert PriceFeed.compact_scanned_blocks(10, 100) == 16
      assert PriceFeed.scanned_through(10) == 16
      refute Repo.exists?(from(s in PriceFeedScannedBlock, where: s.status == "scanned" and s.block_number <= 16))
      assert Repo.get!(PriceFeedScannedBlock, 11).status == "failed"
      assert Repo.get!(PriceFeedScannedBlock, 12).status == "unavailable"
    end

    test "compact_scanned_blocks advances over contiguous rows, keeps unscannable rows and bounds catch-up" do
      Enum.each(10..20, &insert(:block, number: &1))
      Repo.insert_all(PriceFeedScannedBlock, Enum.map([10, 11, 12, 13, 14, 16, 18], &%{block_number: &1}))
      :ok = PriceFeed.mark_unscannable(15, "failed", "{:unreachable, \"node\"}")

      assert PriceFeed.scanned_through(10) == 9
      assert PriceFeed.compact_scanned_blocks(10, 2) == 11
      assert PriceFeed.scanned_through(10) == 11
      refute Repo.get(PriceFeedScannedBlock, 10)
      refute Repo.get(PriceFeedScannedBlock, 11)
      assert Repo.get(PriceFeedScannedBlock, 12)

      assert PriceFeed.compact_scanned_blocks(10, 100) == 16
      assert PriceFeed.compact_scanned_blocks(10, 100) == 16

      assert Repo.all(from(s in PriceFeedScannedBlock, order_by: s.block_number, select: {s.block_number, s.status})) ==
               [{15, "failed"}, {18, "scanned"}]

      assert {:ok, numbers} = PriceFeed.stream_unscanned_block_numbers([], &[&1 | &2], 10)
      assert Enum.reverse(numbers) == [15, 17, 19, 20]

      assert PriceFeed.scanned_through(5) == 4
      assert {:ok, numbers} = PriceFeed.stream_unscanned_block_numbers([], &[&1 | &2], 5)
      assert Enum.reverse(numbers) == [15, 10, 11, 12, 13, 14, 16, 17, 19, 20]
    end

    test "a stale compaction write never moves the watermark back" do
      Repo.insert_all(PriceFeedScannedBlock, Enum.map(10..12, &%{block_number: &1}))
      :ok = PriceFeed.mark_unscannable(13, "failed", "unreachable")
      :ok = PriceFeed.mark_unscannable(14, "unavailable", "pruned")

      assert PriceFeed.scanned_through(10) == 9
      assert PriceFeed.compact_scanned_blocks(10, 100) == 14
      assert PriceFeed.scanned_through(10) == 14
      assert PriceFeed.advance_scanned_through(10, 12) == 14
      assert PriceFeed.scanned_through(10) == 14
      assert PriceFeed.compact_scanned_blocks(10, 100) == 14

      Repo.insert_all(PriceFeedScannedBlock, Enum.map([11, 15, 16, 18], &%{block_number: &1}))

      assert PriceFeed.compact_scanned_blocks(10, 100) == 16
      assert PriceFeed.scanned_through(10) == 16

      refute Repo.get(PriceFeedScannedBlock, 11)

      assert Repo.all(from(s in PriceFeedScannedBlock, order_by: s.block_number, select: {s.block_number, s.status})) ==
               [{13, "failed"}, {14, "unavailable"}, {18, "scanned"}]
    end

    test "a status outside the known set is refused" do
      assert_raise Postgrex.Error, ~r/paxeer_x_price_feed_scanned_blocks_status_check/, fn ->
        Repo.insert_all(PriceFeedScannedBlock, [%{block_number: 1, status: "done"}])
      end
    end
  end

  describe "delete_expired_updates/2" do
    test "retention keeps the newest submission of every market", %{update: update} do
      now = DateTime.utc_now()
      btc = Enum.find(update.observations, &(&1.market_id == 0))
      bnb = Enum.find(update.observations, &(&1.market_id == 17))
      unlisted = Enum.find(update.observations, &(&1.market_id == 1))

      for {number, age_days, consensus, status, observations} <- [
            {1, 45, true, 1, [btc, bnb]},
            {2, 40, true, 1, [btc, bnb, unlisted]},
            {3, 35, true, 1, [btc]},
            {4, 32, false, 1, [btc, bnb]},
            {5, 1, false, 1, [btc, bnb]},
            {6, 31, true, 0, [btc, bnb]},
            {7, 31, true, 1, [%{btc | accepted: false}, %{bnb | accepted: false}]}
          ] do
        block =
          insert(:block,
            number: number,
            consensus: consensus,
            timestamp: DateTime.add(now, -age_days * 86_400, :second)
          )

        updates =
          for index <- 0..if(number == 3, do: 1, else: 0) do
            %{
              update
              | hash: "0x" <> String.pad_leading(Integer.to_string(number * 2 + index, 16), 64, "0"),
                index: index,
                status: status,
                observations: observations
            }
          end

        assert {:ok, _} = PriceFeed.replace_block_updates(block, updates)
      end

      assert 2 ==
               PriceFeed.upsert_markets([
                 %{market_id: 0, symbol: "BTC", chainflow_symbol: "BTC"},
                 %{market_id: 17, symbol: "BNB", chainflow_symbol: "BNB"}
               ])

      assert [
               {%PriceMarket{market_id: 0}, %PriceObservation{block_number: 3, update: %{index: 1}}},
               {%PriceMarket{market_id: 17}, %PriceObservation{block_number: 2, update: %{timestamp: timestamp}}}
             ] = before_retention = PriceFeed.latest_per_market()

      assert DateTime.compare(timestamp, DateTime.add(now, -40 * 86_400, :second)) == :eq

      assert PriceFeed.delete_expired_updates(30, 1) == 1
      assert PriceFeed.delete_expired_updates(30, 1) == 1
      assert PriceFeed.delete_expired_updates(30, 1) == 1
      assert PriceFeed.delete_expired_updates(30, 1) == 1
      assert PriceFeed.delete_expired_updates(30, 1) == 1
      assert PriceFeed.delete_expired_updates(30, 1) == 0
      assert PriceFeed.latest_per_market() == before_retention

      assert Repo.all(from(u in PriceUpdate, order_by: [u.block_number, u.index], select: {u.block_number, u.index})) ==
               [{2, 0}, {3, 1}, {5, 0}]

      assert Repo.get_by!(PriceObservation, market_id: 1).block_number == 2
      refute Repo.exists?(from(o in PriceObservation, where: o.block_number in [1, 4, 6, 7]))
    end

    test "deletes the submissions older than the retention period oldest first in bounded batches", %{
      update: update
    } do
      now = DateTime.utc_now()

      for {number, age_days} <- [{1, 40}, {2, 35}, {3, 31}, {4, 1}] do
        block = insert(:block, number: number, timestamp: DateTime.add(now, -age_days * 86_400, :second))
        hash = "0x" <> String.pad_leading(Integer.to_string(number, 16), 64, "0")
        {:ok, 1} = PriceFeed.replace_block_updates(block, [%{update | hash: hash}])
      end

      assert Repo.aggregate(PriceObservation, :count) == 4 * 18

      assert PriceFeed.delete_expired_updates(30, 2) == 2
      assert Repo.all(from(u in PriceUpdate, order_by: u.block_number, select: u.block_number)) == [3, 4]
      assert PriceFeed.delete_expired_updates(30, 2) == 1
      assert PriceFeed.delete_expired_updates(30, 2) == 0
      assert Repo.all(from(u in PriceUpdate, select: u.block_number)) == [4]
      assert Repo.all(from(o in PriceObservation, distinct: true, select: o.block_number)) == [4]
    end
  end

  describe "mark_unscannable/3" do
    test "records a distinct state that catch-up skips when unavailable, rescans when failed and a later scan clears",
         %{update: update} do
      Enum.each([30, 31], &insert(:block, number: &1))

      assert :ok = PriceFeed.mark_unscannable(30, "unavailable", "{:height_unavailable, \"node\"}")
      assert :ok = PriceFeed.mark_unscannable(31, "failed", "{:unreachable, \"node\"}")

      assert %PriceFeedScannedBlock{status: "unavailable"} = Repo.get(PriceFeedScannedBlock, 30)

      assert %PriceFeedScannedBlock{status: "failed", error: "{:unreachable, \"node\"}"} =
               Repo.get(PriceFeedScannedBlock, 31)

      assert {:ok, [31]} = PriceFeed.stream_unscanned_block_numbers([], &[&1 | &2], 30)

      {:ok, 1} = PriceFeed.replace_block_updates(Repo.get_by!(Block, number: 30), [update])
      assert %PriceFeedScannedBlock{status: "scanned", error: nil} = Repo.get(PriceFeedScannedBlock, 30)
    end
  end

  describe "stream_unscanned_block_numbers/3" do
    test "selects consensus heights at or above the start that are not scanned yet", %{update: update} do
      Enum.each([4, 5, 7], &insert(:block, number: &1))
      insert(:block, number: 6, consensus: false)
      {:ok, 1} = PriceFeed.replace_block_updates(Repo.get_by!(Block, number: 7), [update])

      assert {:ok, numbers} = PriceFeed.stream_unscanned_block_numbers([], &[&1 | &2], 5)
      assert Enum.reverse(numbers) == [5]
    end
  end

  defp seed_list_updates(update) do
    for number <- 1..40 do
      block = insert(:block, number: number)

      updates =
        for index <- 0..99 do
          %{
            update
            | hash: "0x" <> String.pad_leading(Integer.to_string(number * 100 + index, 16), 64, "0"),
              index: index,
              observations: [hd(update.observations)]
          }
        end

      assert {:ok, 100} = PriceFeed.replace_block_updates(block, updates)
    end

    for table <- ["blocks", "paxeer_x_price_updates", "paxeer_x_price_observations"] do
      Repo.query!("ANALYZE " <> table)
    end
  end

  defp explain(query) do
    Repo.query!("SET LOCAL enable_seqscan = off")
    Repo.query!("SET LOCAL enable_bitmapscan = off")
    Ecto.Adapters.SQL.explain(Repo, :all, query)
  end

  defp cast_address(hex) do
    {:ok, hash} = Explorer.Chain.Hash.Address.cast(if String.starts_with?(hex, "0x"), do: hex, else: "0x" <> hex)
    hash
  end
end
