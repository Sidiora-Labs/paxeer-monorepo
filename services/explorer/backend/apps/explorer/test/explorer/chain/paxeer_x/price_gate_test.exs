defmodule Explorer.Chain.PaxeerX.PriceGateTest do
  use ExUnit.Case, async: false

  import Explorer.Factory

  alias Ecto.Adapters.SQL.Sandbox
  alias Explorer.Chain.PaxeerX.{PriceFeed, PriceFeedScannedBlock, PriceGate}
  alias Explorer.Repo

  setup do
    :ok = Sandbox.mode(Repo, :manual)
    :ok = Sandbox.checkout(Repo)
    :ok
  end

  test "replacement can queue before the caller has permission to check out a connection" do
    block = insert(:block)
    owner = self()

    monitor =
      PriceGate.write(fn ->
        # A plain process has no inherited sandbox permissions.
        {pid, monitor} =
          spawn_monitor(fn ->
            send(owner, {:stored, PriceFeed.replace_block_updates(block, [])})
          end)

        await_writers([pid])
        :ok = Sandbox.allow(Repo, owner, pid)
        monitor
      end)

    assert_receive {:stored, {:ok, 0}}, 2_000
    assert_receive {:DOWN, ^monitor, :process, _, :normal}
    assert Repo.get!(PriceFeedScannedBlock, block.number).status == "scanned"
  end

  test "writers remain FIFO across a dead waiter" do
    owner = self()
    enqueue = fn tag -> Task.async(fn -> PriceGate.write(fn -> send(owner, {:entered, tag}) end) end) end

    {first, last} =
      PriceGate.write(fn ->
        first = enqueue.(:first)
        await_writers([first.pid])
        dead = enqueue.(:dead)
        await_writers([first.pid, dead.pid])
        last = enqueue.(:last)
        await_writers([first.pid, dead.pid, last.pid])
        Task.shutdown(dead, :brutal_kill)
        {first, last}
      end)

    Task.await(first)
    Task.await(last)
    assert_receive {:entered, tag}
    assert tag == :first
    assert_receive {:entered, :last}
    refute_received {:entered, :dead}
  end

  test "ordinary reads take no permits even inside another read" do
    PriceGate.read(fn ->
      PriceGate.read(fn -> assert :sys.get_state(PriceGate).active == %{} end)
    end)
  end

  test "six configured slots admit six histories independently of a writer" do
    {:ok, state} = PriceGate.init(nil)
    state = %{state | limit: 6}

    :sys.replace_state(PriceGate, fn _ -> state end)
    on_exit(fn -> :sys.replace_state(PriceGate, fn _ -> elem(PriceGate.init(nil), 1) end) end)

    PriceGate.write(fn ->
      hold_histories(6)
    end)

    assert :sys.get_state(PriceGate).active == %{}
  end

  test "restarting the gate interrupts waiting writers but ordinary reads still work" do
    PriceGate.write(fn ->
      writer = Task.async(fn -> catch_exit(PriceGate.write(fn -> :unexpected end)) end)
      await_writers([writer.pid])
      :ok = Supervisor.terminate_child(Explorer.Supervisor, PriceGate)

      try do
        assert {:shutdown, {GenServer, :call, _}} = Task.await(writer)
        assert PriceGate.read(fn -> Repo.query!("SELECT 1").rows end) == [[1]]
      after
        {:ok, _} = Supervisor.restart_child(Explorer.Supervisor, PriceGate)
      end
    end)

    assert PriceGate.write(fn -> :ok end) == :ok
    assert :sys.get_state(PriceGate).active == %{}
  end

  defp hold_histories(0) do
    assert_raise PriceGate.Unavailable, fn -> PriceGate.read(fn -> :unexpected end, :history) end
  end

  defp hold_histories(count), do: PriceGate.read(fn -> hold_histories(count - 1) end, :history)

  defp await_writers(expected) do
    await_state(fn state -> Enum.map(:queue.to_list(state.writers), &elem(&1, 0)) == expected end)
  end

  defp await_state(check, attempts \\ 200) do
    cond do
      check.(:sys.get_state(PriceGate)) ->
        :ok

      attempts == 0 ->
        flunk("gate did not reach expected state")

      true ->
        Process.sleep(5)
        await_state(check, attempts - 1)
    end
  end
end
