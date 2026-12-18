defmodule Explorer.Chain.Cache.Counters.AddressActivity do
  @moduledoc """
  Short-lived address counts. Only the first reader waits for a result, and
  only within its budget. A stale value remains usable during refresh.
  """

  @fresh_ms 1_000
  @wait_ms 500

  def fetch(key, count) do
    now = System.monotonic_time(:millisecond)

    case ConCache.get(__MODULE__, key) do
      {value, at} when now - at < @fresh_ms ->
        value

      {value, _} ->
        Task.Supervisor.start_child(Explorer.TaskSupervisor, fn -> refresh(key, count) end)
        value

      nil ->
        task = Task.Supervisor.async_nolink(Explorer.TaskSupervisor, fn -> refresh(key, count) end)

        case Task.yield(task, @wait_ms) || Task.ignore(task) do
          {:ok, value} -> value
          _ -> 0
        end
    end
  end

  defp refresh(key, count) do
    ConCache.isolated(__MODULE__, key, fn ->
      now = System.monotonic_time(:millisecond)

      case ConCache.get(__MODULE__, key) do
        {value, at} when now - at < @fresh_ms ->
          value

        _ ->
          value = count.()
          ConCache.dirty_put(__MODULE__, key, {value, System.monotonic_time(:millisecond)})
          value
      end
    end)
  end
end
