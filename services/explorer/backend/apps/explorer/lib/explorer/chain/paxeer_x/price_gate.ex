defmodule Explorer.Chain.PaxeerX.PriceGate do
  @moduledoc """
  Local admission before checkout. The caller keeps transaction ownership.
  Writers wait in FIFO order. Readers have a bounded queue and a deadline,
  with capacity reserved for short reads when history is busy.
  """
  use GenServer
  require Logger

  defmodule Unavailable do
    defexception message: "Price submissions temporarily unavailable"
  end

  def start_link(_), do: GenServer.start_link(__MODULE__, nil, name: __MODULE__)

  def write(fun), do: run(:writer, fun)

  def read(fun, kind \\ :reader) do
    run(kind, fn -> Explorer.Repo.replica().checkout(fun, timeout: 2_000) end)
  rescue
    _ in [DBConnection.ConnectionError, Postgrex.Error] -> raise Unavailable
  end

  defp run(kind, fun) do
    case GenServer.call(__MODULE__, kind, :infinity) do
      :busy ->
        raise Unavailable

      ref ->
        try do
          fun.()
        after
          GenServer.cast(__MODULE__, {:release, ref})
        end
    end
  end

  @impl true
  def init(_) do
    limit = max(1, Application.get_env(:explorer, :price_read_limit, 6))
    {:ok, %{limit: limit, active: %{}, writers: :queue.new(), readers: [], warned: nil}}
  end

  @impl true
  def handle_call(:writer, from, state) do
    if :writer in Map.values(state.active) do
      {:noreply, %{state | writers: :queue.in(from, state.writers)}}
    else
      {:noreply, grant(state, from, :writer)}
    end
  end

  def handle_call(kind, from, state) do
    used = Enum.count(state.active, fn {_, k} -> k != :writer end)

    cond do
      kind == :history and used >= max(1, state.limit - 2) ->
        {:reply, :busy, warn(state)}

      used < state.limit ->
        {:noreply, grant(state, from, kind)}

      length(state.readers) < 48 ->
        timer = Process.send_after(self(), {:expire, from}, 400)
        {:noreply, %{warn(state) | readers: state.readers ++ [{from, timer}]}}

      true ->
        {:reply, :busy, warn(state)}
    end
  end

  @impl true
  def handle_cast({:release, ref}, state), do: {:noreply, release(state, ref)}

  @impl true
  def handle_info({:DOWN, ref, :process, _, _}, state), do: {:noreply, release(state, ref)}

  def handle_info({:expire, from}, state) do
    if List.keymember?(state.readers, from, 0), do: GenServer.reply(from, :busy)
    {:noreply, %{state | readers: List.keydelete(state.readers, from, 0)}}
  end

  defp grant(state, {pid, _} = from, kind) do
    ref = Process.monitor(pid)
    GenServer.reply(from, ref)
    %{state | active: Map.put(state.active, ref, kind)}
  end

  defp release(state, ref) do
    Process.demonitor(ref, [:flush])
    {kind, active} = Map.pop(state.active, ref)
    state = %{state | active: active}

    case kind do
      nil ->
        state

      :writer ->
        case :queue.out(state.writers) do
          {:empty, _} -> state
          {{:value, from}, rest} -> grant(%{state | writers: rest}, from, :writer)
        end

      _ ->
        case state.readers do
          [] ->
            state

          [{from, timer} | rest] ->
            Process.cancel_timer(timer)
            grant(%{state | readers: rest}, from, :reader)
        end
    end
  end

  defp warn(state) do
    now = System.monotonic_time(:second)

    if is_nil(state.warned) or now - state.warned >= 60 do
      Logger.warning("Price submission read limit reached")
      %{state | warned: now}
    else
      state
    end
  end
end
