defmodule Explorer.Chain.Address.DetailLookup do
  @moduledoc """
  Shares an in-flight lookup between detail requests on this node. Only the
  supervisor owns the work. Callers can stop waiting independently.
  """

  @retry_after 30_000

  @doc "Starts a bounded refresh or joins the one already running for this key."
  def start(key, timeout, fetch, options \\ []) do
    ConCache.isolated(__MODULE__, key, fn ->
      now = System.monotonic_time(:millisecond)

      case ConCache.get(__MODULE__, key) do
        {:running, pid} -> pid
        {:cooldown, until} when until > now -> nil
        _ -> launch(key, timeout, fetch, options)
      end
    end)
  end

  defp launch(key, timeout, fetch, options) do
    supervisor = Keyword.get(options, :supervisor, Explorer.TaskSupervisor)

    case Task.Supervisor.start_child(supervisor, fn -> run(key, timeout, fetch, options) end) do
      {:ok, pid} ->
        # Completion takes the same lock, even if the fetch returns immediately.
        ConCache.dirty_put(__MODULE__, key, %ConCache.Item{value: {:running, pid}, ttl: timeout + 1_000})
        pid

      {:error, :max_children} ->
        nil
    end
  end

  defp run(key, timeout, fetch, options) do
    task = Task.Supervisor.async_nolink(Explorer.TaskSupervisor, fetch)
    outcome = Task.yield(task, timeout) || Task.shutdown(task, :brutal_kill)

    if on_finish = options[:on_finish], do: on_finish.(outcome)

    case outcome do
      {:ok, :ok} ->
        ConCache.delete(__MODULE__, key)

      _ ->
        until = System.monotonic_time(:millisecond) + @retry_after
        ConCache.put(__MODULE__, key, %ConCache.Item{value: {:cooldown, until}, ttl: @retry_after})
    end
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
