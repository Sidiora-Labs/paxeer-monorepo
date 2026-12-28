defmodule Explorer.Market.TokenFigures.History do
  @moduledoc false
  import Explorer.Market.TokenFigures.Values
  alias Explorer.Market.Source.Chainflow
  alias Explorer.Market.TokenFigures.Launchpad

  @day 86_400
  @hour 3600
  def step(time, width), do: div(time, width) * width

  def pool_history(base, pool, now, kind) do
    {resolution, from} =
      case kind do
        :hours -> {"1h", step(now, @hour) - 199 * @hour}
        :days -> {"1d", step(pool.created || 0, @day)}
      end

    with {:ok, rows} <- launch(base, pool.id, resolution, from, now, :detail) do
      {:ok, %{from: from, rows: rows, position: pool.position}}
    end
  end

  def launch(base, id, resolution, from, to, class) do
    query = URI.encode_query(interval: resolution, from: iso(from), to: iso(to), limit: 1000)

    with {:ok, rows, _} <- Launchpad.pages(base <> "/v2/pools/" <> id <> "/candles?" <> query, class) do
      items = candles(rows, id)
      if items == [] and Enum.any?(rows, &(&1["synthetic"] != true)), do: :error, else: {:ok, items}
    end
  end

  defp iso(t), do: t |> DateTime.from_unix!() |> DateTime.to_iso8601()

  def candles(rows, id) do
    rows
    |> Enum.filter(fn row ->
      row["synthetic"] != true and row["quarantined"] != true and row["duplicate"] != true and
        String.downcase(row["poolAddress"] || "") == id and unix(row["start"]) != nil
    end)
    |> Enum.group_by(&unix(&1["start"]))
    |> Enum.flat_map(fn {t, versions} ->
      row = Enum.max_by(versions, &(integer(&1["revision"]) || 0))

      prices =
        Enum.map(~w(open high low close), fn key ->
          ratio(integer(row[key]["numerator"]), integer(row[key]["denominator"]))
        end)

      case prices do
        [o, h, l, c] when nil not in [o, h, l, c] ->
          buy = integer(row["buyVolumeUsdlRaw"])
          sell = integer(row["sellVolumeUsdlRaw"])
          [%{t: t, o: o, h: h, l: l, c: c, v: if(buy && sell, do: scaled(buy + sell, 6))}]

        _ ->
          []
      end
    end)
    |> Enum.sort_by(& &1.t)
  end

  def chainflow(feed, resolution, from, to) do
    case Chainflow.candles(feed, resolution, from, to) do
      {:ok, %{"s" => "no_data"}} ->
        {:ok, []}

      {:ok, %{"s" => "ok"} = data} ->
        columns = Enum.map(~w(t o h l c), &data[&1])

        if Enum.all?(columns, &is_list/1) && Enum.uniq(Enum.map(columns, &length/1)) |> length() == 1 do
          rows =
            for {t, o, h, l, c} <- Enum.zip(columns), is_integer(t) do
              %{t: t, o: string(o), h: string(h), l: string(l), c: string(c), v: nil}
            end

          if length(rows) == length(data["t"]) and Enum.all?(rows, &(&1.o && &1.h && &1.l && &1.c)) do
            {:ok, Enum.sort_by(rows, & &1.t)}
          else
            :error
          end
        else
          :error
        end

      _ ->
        :error
    end
  end

  def summary(rows, price, created, now, source) do
    start = step(now, @hour) - 23 * @hour
    rows = Enum.take_while(rows, &(&1.t <= now))
    recent = Enum.filter(rows, &(&1.t >= start))
    initial = close(rows, start)
    by_hour = Map.new(recent, &{&1.t, &1.c})

    spark =
      0..23 |> Enum.scan(initial, fn i, last -> Map.get(by_hour, start + i * @hour, last) end) |> Enum.reject(&is_nil/1)

    week = now - 7 * @day

    range =
      if source == :chainflow and recent != [] and price != nil, do: [%{h: price, l: price} | recent], else: recent

    common = %{
      spark: spark,
      high_24h_usd: extreme(range, :h, &Decimal.max/2),
      low_24h_usd: extreme(range, :l, &Decimal.min/2),
      change_7d: if(is_nil(created) or created <= week, do: change(price, close(rows, week)))
    }

    case source do
      :chainflow ->
        Map.merge(common, %{
          hours_24h: completed_hours(rows, now),
          change_24h: change(price, close(rows, now - @day + @hour))
        })

      :launchpad ->
        common
    end
  end

  defp completed_hours(rows, now) do
    finish = step(now, @hour)

    rows
    |> Enum.filter(&(&1.t >= finish - @day and &1.t < finish))
    |> MapSet.new(&step(&1.t, @hour))
    |> MapSet.size()
  end

  def minute_figures(%{rows: rows, seen: seen}, price, now) when now - seen <= 900 do
    target = now - @hour

    case rows |> Enum.take_while(&(&1.t + 60 <= target)) |> List.last() do
      %{t: t, c: base} when target - (t + 60) <= 600 ->
        %{price_1h_ago_usd: base, price_1h_ago_at: t + 60, change_1h: change(price, base)}

      _ ->
        %{}
    end
  end

  def minute_figures(_, _, _), do: %{}

  def older_closes(row, spark, %{rows: rows}, now) when is_integer(now) do
    week = now - 7 * @day
    base = rows |> Enum.take_while(&(&1.t + @day <= week)) |> List.last()

    row =
      if is_nil(row.change_7d) && base && (is_nil(row.created_at) or row.created_at <= week) do
        %{row | change_7d: change(row.price_usd, base.c)}
      else
        row
      end

    before = rows |> Enum.take_while(&(&1.t + @day <= step(now, @hour) - 23 * @hour)) |> List.last()
    {row, if(before, do: List.duplicate(before.c, 24 - length(spark)) ++ spark, else: spark)}
  end

  def older_closes(row, spark, _, _), do: {row, spark}

  defp close(rows, time) do
    case rows |> Enum.take_while(&(&1.t + @hour <= time)) |> List.last() do
      nil -> nil
      row -> row.c
    end
  end

  defp extreme([], _, _), do: nil
  defp extreme(rows, field, fun), do: rows |> Enum.map(&Decimal.new(&1[field])) |> Enum.reduce(fun) |> string()
end
