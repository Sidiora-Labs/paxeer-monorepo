defmodule Explorer.Chain.Transaction.History.TodayStatsTest do
  use Explorer.DataCase, async: false

  alias Explorer.Chain.PaxeerX.PriceCounters
  alias Explorer.Chain.Transaction.History.TodayStats

  test "empty until the first renewal, then only canonical transactions in this UTC date" do
    now = ~U[2025-05-02 23:59:59Z]
    date = DateTime.to_date(now)
    block = insert(:block, timestamp: ~U[2025-05-02 00:00:00Z])
    insert(:transaction) |> with_block(block, gas_used: 21_000)
    insert(:transaction) |> with_block(insert(:block, timestamp: ~U[2025-05-03 00:00:00Z]), gas_used: 30_000)
    fork = insert(:block, timestamp: now)
    insert(:transaction) |> with_block(fork)
    Repo.update!(change(fork, consensus: false))

    assert %{transactions: nil, price_submissions: nil, evm_transactions: nil, gas_used: nil} = TodayStats.current(date)
    assert :updated = TodayStats.renew(now)
    assert %{transactions: 1, price_submissions: 0, evm_transactions: 1, gas_used: gas} = TodayStats.current(date)
    assert Decimal.equal?(gas, 21_000)

    midnight = ~U[2025-05-03 00:00:00Z]
    next_date = DateTime.to_date(midnight)
    assert %{transactions: nil, gas_used: nil} = TodayStats.current(next_date)
    assert :updated = TodayStats.renew(midnight)
    assert %{transactions: 1, gas_used: next_gas} = TodayStats.current(next_date)
    assert Decimal.equal?(next_gas, 30_000)
  end

  test "the snapshot survives a worker restart and the next minute picks up imports" do
    block = insert(:block, timestamp: DateTime.utc_now())
    insert(:transaction) |> with_block(block)
    pid = start_supervised!({PriceCounters, :today})
    assert :today = :sys.get_state(pid)
    assert %{transactions: 1} = TodayStats.current()
    assert :ok = stop_supervised({PriceCounters, :today})
    assert %{transactions: 1} = TodayStats.current()
    restarted = start_supervised!({PriceCounters, :today})
    assert :today = :sys.get_state(restarted)
    assert %{transactions: 1} = TodayStats.current()

    timestamp = ~U[2025-01-01 12:00:00Z]
    later = insert(:block, timestamp: timestamp)
    assert :updated = TodayStats.renew(timestamp)
    insert(:transaction) |> with_block(later)
    assert :fresh = TodayStats.renew(DateTime.add(timestamp, 59))
    assert TodayStats.current(~D[2025-01-01]).transactions == 0
    assert :updated = TodayStats.renew(DateTime.add(timestamp, 60))
    assert TodayStats.current(~D[2025-01-01]).transactions == 1
  end

  test "overlapping renewals on separate connections have one writer" do
    now = ~U[2025-04-15 12:00:00Z]
    insert(:transaction) |> with_block(insert(:block, timestamp: now))

    # The sandbox keeps the winner's transaction open while another session tries to renew.
    assert :updated = TodayStats.renew(now)
    {:ok, replica} = Repo.start_link(name: nil, pool: DBConnection.ConnectionPool, pool_size: 1)
    previous = Repo.put_dynamic_repo(replica)

    try do
      assert :busy = TodayStats.renew(now)
    after
      Repo.put_dynamic_repo(previous)
      Supervisor.stop(replica)
    end

    assert :fresh = TodayStats.renew(now)
    assert TodayStats.current(DateTime.to_date(now)).transactions == 1
  end
end
