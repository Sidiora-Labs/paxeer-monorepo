defmodule BlockScoutWeb.RateLimitClock do
  @moduledoc false

  # Keep each request sequence inside one fixed window, including the 500 ms limit.
  # Only the clock is replaced. Hammer still counts and expires the real ETS buckets.
  def freeze(_context) do
    :ok = :meck.new(Hammer.ETS, [:passthrough, :no_link, :no_history])
    ExUnit.Callbacks.on_exit(fn -> :meck.unload(Hammer.ETS) end)
    :meck.expect(Hammer.ETS, :now, fn -> Process.get(__MODULE__, 250) end)
  end

  def advance(milliseconds) do
    Process.put(__MODULE__, Hammer.ETS.now() + milliseconds)
  end
end
