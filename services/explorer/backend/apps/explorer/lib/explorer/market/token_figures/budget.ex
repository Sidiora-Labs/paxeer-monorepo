defmodule Explorer.Market.TokenFigures.Budget do
  @moduledoc false

  # Leave room for two pool listings and their stats batches even during cold starts.
  defstruct launchpad: [], chainflow: [], pause: nil, delay: 0

  def take(state, source, class, now) do
    # Count launchpad starts for an extra receive timeout plus scheduling margin.
    # A slow earlier request can arrive inside the next rolling minute.
    window = if source == :launchpad, do: 63_000, else: 60_000
    recent = Enum.filter(Map.fetch!(state, source), fn {t, _} -> t > now - window end)

    limit =
      case {source, class} do
        {:launchpad, :range} -> 8
        {:launchpad, :detail} -> 24
        {:launchpad, :stats} -> 40
        {:chainflow, :range} -> 20
      end

    used = Enum.count(recent, fn {_, k} -> k == class end)

    cond do
      source == :launchpad and state.pause != nil and now < state.pause -> {:busy, state}
      used >= limit or length(recent) >= 40 -> {:busy, state}
      true -> {:ok, Map.put(state, source, [{now, class} | recent])}
    end
  end

  def pause(state, seconds, now) do
    delay = if is_integer(seconds) and seconds > 0, do: seconds, else: min(600, max(5, state.delay * 2))
    until = now + delay * 1000
    %{state | delay: delay, pause: max(state.pause || until, until)}
  end
end
