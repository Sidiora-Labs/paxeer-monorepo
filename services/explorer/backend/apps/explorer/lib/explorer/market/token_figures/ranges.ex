defmodule Explorer.Market.TokenFigures.Ranges do
  @moduledoc false
  alias Explorer.Market.TokenFigures
  alias Explorer.Market.TokenFigures.History

  @steps %{"1m" => 60, "5m" => 300, "15m" => 900, "1h" => 3600, "4h" => 14400, "1d" => 86400}

  def get(address, params) do
    with {:ok, data} <- TokenFigures.read({:history, address}) do
      now = data.clock.()
      resolution = params.resolution
      step = Map.fetch!(@steps, resolution)
      last = params[:to] || now
      to = History.step(last, step)
      from = History.step(params[:from] || max(to - 199 * step, 0), step)

      cond do
        params[:from] != nil and params.from > last ->
          :invalid

        data.source == nil ->
          encode(resolution, nil, [])

        true ->
          {key, width, code} = basis(resolution)
          cache = unless data.source == :launchpad && resolution == "4h", do: data[key]

          cond do
            data.first && to + step <= data.first ->
              encode(resolution, data.first, [])

            cache && (from >= cache.from || (data.first && cache.from <= data.first)) && data.first ->
              encode(resolution, data.first, select(cache.rows, from, to, step))

            true ->
              key = {address, resolution, from, to}

              GenServer.call(
                TokenFigures,
                {:range, key, fn -> load(data, resolution, from, to, step, width, code) end},
                2950
              )
          end
      end
    end
  catch
    :exit, _ -> :busy
  end

  defp basis(r) when r in ["1m", "5m", "15m"], do: {:minutes, 60, "1"}
  defp basis(r) when r in ["1h", "4h"], do: {:hours, 3600, "60"}
  defp basis("1d"), do: {:days, 86400, "1D"}

  defp load(data, resolution, from, to, step, width, code) do
    with {:ok, rows} <- fetch(data, resolution, from, to, step, width, code),
         {:ok, first} <- earliest(data, resolution, from, rows) do
      encode(resolution, first, select(rows, from, to, step))
    end
  end

  defp earliest(%{first: first}, _, _, _) when is_integer(first), do: {:ok, first}

  defp earliest(data, "1d", 0, rows) do
    if rows == [], do: {:ok, data.first}, else: {:ok, hd(rows).t}
  end

  defp earliest(data, _, _, _) do
    with {:ok, rows} <- fetch(data, "1d", 0, data.clock.(), 86400, 86400, "1D") do
      {:ok, if(rows != [], do: hd(rows).t)}
    end
  end

  defp fetch(%{source: :launchpad} = data, resolution, from, to, step, _, _) do
    if to + step <= data.start do
      {:ok, []}
    else
      History.launch(data.base, data.id, resolution, max(from, data.start), to + step - 1, :range)
    end
  end

  defp fetch(data, _, from, to, step, width, code) do
    finish = to + step - 1
    start = max(from, to - 499 * step)

    start..finish//(width * 1000)
    |> Enum.reduce_while({:ok, []}, fn t, {:ok, rows} ->
      with :ok <- GenServer.call(TokenFigures, {:permit, :chainflow, :range}),
           {:ok, more} <- History.chainflow(data.source, code, t, min(finish, t + width * 1000 - 1)) do
        {:cont, {:ok, rows ++ more}}
      else
        error -> {:halt, error}
      end
    end)
  end

  def select(rows, from, to, step) do
    rows
    |> Enum.filter(&(&1.t >= from and &1.t < to + step))
    |> Enum.sort_by(& &1.t)
    |> Enum.uniq_by(& &1.t)
    |> Enum.chunk_by(&History.step(&1.t, step))
    |> Enum.take(-500)
    |> Enum.map(fn [first | _] = group ->
      Enum.reduce(tl(group), %{first | t: History.step(first.t, step)}, fn item, acc ->
        %{acc | h: extreme(item.h, acc.h, :gt), l: extreme(item.l, acc.l, :lt), c: item.c, v: nil}
      end)
    end)
  end

  defp extreme(a, b, cmp), do: if(Decimal.compare(a, b) == cmp, do: a, else: b)

  defp encode(resolution, first, items),
    do: {:ok, Jason.encode!(%{resolution: resolution, first_t: first, items: items})}
end
