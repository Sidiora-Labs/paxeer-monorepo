defmodule Explorer.Chain.PaxeerX.PriceGate do
  @moduledoc """
  Local admission before checkout. The caller keeps transaction ownership.
  Writers wait in FIFO order. Only paged market histories need a read permit.
  """
  use GenServer
  require Logger

  defmodule Unavailable do
    defexception message: "Price submissions temporarily unavailable"
  end

  def start_link(_), do: GenServer.start_link(__MODULE__, nil, name: __MODULE__)

  def write(fun), do: run(:writer, fun)

  def read(fun, kind \\ :reader) do
    case kind do
      :reader -> fun.()
      :history -> run(:history, fun)
    end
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
    limit = max(1, Application.get_env(:explorer, :price_read_limit, 4))
    {:ok, %{limit: limit, active: %{}, writers: :queue.new(), warned: nil}}
  end

  @impl true
  def handle_call(:writer, from, state) do
    if :writer in Map.values(state.active) do
      {:noreply, %{state | writers: :queue.in(from, state.writers)}}
    else
      {:noreply, grant(state, from, :writer)}
    end
  end

  def handle_call(:history, from, state) do
    if Enum.count(state.active, fn {_, kind} -> kind == :history end) < state.limit do
      {:noreply, grant(state, from, :history)}
    else
      {:reply, :busy, warn(state)}
    end
  end

  @impl true
  def handle_cast({:release, ref}, state), do: {:noreply, release(state, ref)}

  @impl true
  def handle_info({:DOWN, ref, :process, _, _}, state), do: {:noreply, release(state, ref)}

  defp grant(state, {pid, _} = from, kind) do
    ref = Process.monitor(pid)
    GenServer.reply(from, ref)
    %{state | active: Map.put(state.active, ref, kind)}
  end

  defp release(state, ref) do
    Process.demonitor(ref, [:flush])
    {kind, active} = Map.pop(state.active, ref)
    state = %{state | active: active}

    case {kind, :queue.out(state.writers)} do
      {:writer, {{:value, from}, rest}} -> grant(%{state | writers: rest}, from, :writer)
      _ -> state
    end
  end

  defp warn(state) do
    now = System.monotonic_time(:second)

    if is_nil(state.warned) or now - state.warned >= 60 do
      Logger.warning("Market history read limit reached")
      %{state | warned: now}
    else
      state
    end
  end
end
