defmodule Explorer.Chain.Address.DetailLookup do
  @moduledoc """
  Shares an in-flight lookup between detail requests on this node. Only the
  supervisor owns the work. Callers can stop waiting independently.
  """

  @retry_after 30_000

  @doc "Starts a bounded refresh or joins the one already running for this key."
  def start(key, timeout, fetch, failure_key \\ nil) do
    ConCache.isolated(__MODULE__, key, fn ->
      now = System.monotonic_time(:millisecond)

      failure_key = failure_key || key

      case ConCache.get(__MODULE__, key) || ConCache.get(__MODULE__, failure_key) do
        {:running, pid} -> pid
        {:cooldown, until} when until > now -> nil
        _ -> launch(key, timeout, fetch, failure_key)
      end
    end)
  end

  defp launch(key, timeout, fetch, failure_key) do
    {:ok, pid} =
      Task.Supervisor.start_child(Explorer.TaskSupervisor, fn ->
        task = Task.Supervisor.async_nolink(Explorer.TaskSupervisor, fetch)

        case Task.yield(task, timeout) || Task.shutdown(task, :brutal_kill) do
          {:ok, :ok} -> ConCache.delete(__MODULE__, key)
          _ -> cooldown(key, failure_key)
        end
      end)

    # Completion takes the same lock, even if the fetch returns immediately.
    ConCache.dirty_put(__MODULE__, key, %ConCache.Item{value: {:running, pid}, ttl: timeout + 1_000})
    pid
  end

  defp cooldown(key, failure_key) do
    until = System.monotonic_time(:millisecond) + @retry_after
    ConCache.put(__MODULE__, failure_key, {:cooldown, until})
    if failure_key != key, do: ConCache.delete(__MODULE__, key)
  end

  @doc "Waits only for the remaining request budget. The result lives in the backing store."
  def wait(nil, _deadline), do: :skipped

  def wait(pid, deadline) do
    ref = Process.monitor(pid)

    receive do
      {:DOWN, ^ref, :process, ^pid, _} -> :finished
    after
      max(0, deadline - System.monotonic_time(:millisecond)) ->
        Process.demonitor(ref, [:flush])
        :timeout
    end
  end
end
