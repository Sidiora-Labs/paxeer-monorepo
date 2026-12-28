defmodule Explorer.Market.TokenFiguresTest do
  use ExUnit.Case, async: true

  alias Explorer.Market.TokenFigures.{Budget, History, Launchpad}

  @now 1_798_440_600
  @stats %{
    "spotPriceWad" => "1854482896240760",
    "priceChangeBps1h" => "0",
    "priceChangeBps24h" => "299",
    "volume24hRaw" => "5056271093",
    "realUsdlBalanceRaw" => "126702142491",
    "circulatingSupplyRaw" => "926285573855596",
    "totalSupplyRaw" => "1000000000000000",
    "circulatingMarketCapUsdlRaw" => "1717780753749",
    "totalSupplyValuationUsdlRaw" => "1854482896240",
    "changeBaselineQuality1h" => "complete",
    "changeBaselineQuality" => "complete",
    "supplyValuationQuality" => "verified",
    "txCount24h" => "39",
    "windowEnd" => "2026-12-28T06:49:00.000Z",
    "watermark" => %{"observedAt" => "2026-12-28T06:49:02.233Z"}
  }
  @token %{created_at: nil, decimals: 6, total_supply: nil}

  defp figures(stats, observed) do
    Launchpad.figures(%{stats: stats, observed: observed, created: @now - 3600}, @token)
  end

  test "verified raw values are scaled once, including for a pool younger than a day" do
    row = figures(@stats, @now)

    for {key, field, divisor} <- [
          {:price_usd, "spotPriceWad", Integer.pow(10, 18)},
          {:change_1h, "priceChangeBps1h", 100},
          {:change_24h, "priceChangeBps24h", 100},
          {:volume_24h_usd, "volume24hRaw", 1_000_000},
          {:liquidity_usd, "realUsdlBalanceRaw", 1_000_000},
          {:market_cap_usd, "circulatingMarketCapUsdlRaw", 1_000_000},
          {:fdv_usd, "totalSupplyValuationUsdlRaw", 1_000_000},
          {:total_supply, "totalSupplyRaw", 1_000_000},
          {:circulating_supply, "circulatingSupplyRaw", 1_000_000}
        ] do
      assert row[key] == Decimal.to_string(Decimal.div(@stats[field], divisor), :normal)
    end

    assert row.trades_24h == 39
    invalid = figures(Map.drop(@stats, ~w(changeBaselineQuality1h changeBaselineQuality supplyValuationQuality)), @now)
    assert [invalid.change_1h, invalid.change_24h, invalid.market_cap_usd, invalid.fdv_usd] == [nil, nil, nil, nil]
  end

  test "a quiet window can only be rolled past 24 hours with a current index" do
    observed = @now + 86_400
    row = figures(@stats, observed)
    assert %{volume_24h_usd: "0", change_24h: "0", change_1h: "0", trades_24h: 0, updated_at: ^observed} = row

    assert %{
             volume_24h_usd: nil,
             change_24h: nil,
             change_1h: nil,
             trades_24h: nil,
             updated_at: 1_798_440_542,
             price_usd: price
           } = figures(@stats, nil)

    assert price == row.price_usd
  end

  test "links follow hosts and description is bounded plain text" do
    urls =
      ~w(javascript:bad http://example.org https://user:pass@example.org https:///path https://x.com/a https://telegram.me/a https://a.gitbook.io https://example.org https://example.net)

    profile =
      Launchpad.profile(%{
        "socialLinks" => Enum.map(urls, &%{"url" => &1, "label" => "Link 1"}),
        "description" => "<b>text</b>\0" <> String.duplicate("a", 1100)
      })

    assert String.length(profile.about) == 1000
    assert String.starts_with?(profile.about, "<b>text</b>a")

    assert profile.links == %{
             website: "https://example.org",
             x: "https://x.com/a",
             telegram: "https://telegram.me/a",
             docs: "https://a.gitbook.io"
           }

    assert Launchpad.profile(%{"socialLinks" => [%{"url" => "https://docs.example.org"}]}).links.docs ==
             "https://docs.example.org"
  end

  test "hour windows carry only earlier closes and seven days uses the last completed close" do
    now = History.step(@now, 3600)
    row = fn offset, c -> %{t: now + offset * 3600, h: c, l: c, c: c} end
    rows = [row.(-169, "4"), row.(-168, "5"), row.(-3, "7"), row.(-1, "6")]
    summary = History.summary(rows, "6", nil, now, :launchpad)
    assert summary.change_7d == "50"
    assert summary.spark == List.duplicate("5", 20) ++ ~w(7 7 6 6)
    assert summary.high_24h_usd == "7" and summary.low_24h_usd == "6"
    assert History.summary(tl(rows), "6", nil, now, :launchpad).change_7d == nil
    young = History.summary(Enum.drop(rows, 2), "6", now - 10800, now, :launchpad)
    assert young.spark == ~w(7 7 6 6)
    assert young.change_7d == nil
  end

  test "only distinct completed hours contribute to coverage" do
    hour = History.step(@now, 3600)
    row = fn offset -> %{t: hour + offset * 3600, h: "3", l: "1", c: "2"} end
    rows = Enum.map(-24..-1, row)
    count = fn data -> History.summary(data, "2", nil, hour + 1, :chainflow).hours_24h end
    assert count.(rows) == 24
    assert count.([row.(-25) | List.delete_at(rows, 6)] ++ [row.(-1), row.(0)]) == 23
    assert count.([row.(0)]) == 0
  end

  test "the latest quote extends the hourly range only when candles exist" do
    rows = [%{t: History.step(@now, 3600), h: "3", l: "1", c: "2"}]
    assert %{high_24h_usd: "4", low_24h_usd: "1"} = History.summary(rows, "4", nil, @now, :chainflow)
    assert %{high_24h_usd: "3", low_24h_usd: "0.5"} = History.summary(rows, "0.5", nil, @now, :chainflow)
    assert %{high_24h_usd: nil, low_24h_usd: nil} = History.summary([], "4", nil, @now, :chainflow)
  end

  test "a sliding minute reserves refresh capacity and honours growing rate limit pauses" do
    full =
      Enum.reduce(
        List.duplicate(:range, 8) ++ List.duplicate(:detail, 24) ++ List.duplicate(:stats, 8),
        struct(Budget),
        fn kind, state ->
          assert {:ok, next} = Budget.take(state, :launchpad, kind, 500)
          next
        end
      )

    assert {:busy, _} = Budget.take(full, :launchpad, :stats, 60_499)
    assert {:busy, _} = Budget.take(full, :launchpad, :stats, 60_500)
    assert {:ok, _} = Budget.take(full, :launchpad, :stats, 63_500)
    paused = Budget.pause(full, 120, 0)
    assert {:busy, _} = Budget.take(paused, :launchpad, :stats, 119_999)
    assert {:ok, _} = Budget.take(paused, :chainflow, :range, 100)
    assert Budget.pause(paused, nil, 120_000).delay > 120
  end

  test "a candle uses the highest revision and both sides of USD volume" do
    pool = "pool"
    price = %{"numerator" => "1393385555501713", "denominator" => "1000000000000000000"}

    raw = %{
      "poolAddress" => pool,
      "start" => "2026-12-20T07:00:00Z",
      "open" => price,
      "high" => price,
      "low" => price,
      "close" => price,
      "revision" => "12",
      "buyVolumeUsdlRaw" => "4000",
      "sellVolumeUsdlRaw" => "4775068460"
    }

    rows = [
      raw,
      %{raw | "revision" => "9", "buyVolumeUsdlRaw" => "0"},
      Map.merge(raw, %{"revision" => "20", "synthetic" => true})
    ]

    assert [item] = History.candles(rows, pool)
    assert Decimal.equal?(item.c, Decimal.div(price["numerator"], price["denominator"]))

    assert Decimal.equal?(
             item.v,
             Decimal.div(Decimal.add(raw["buyVolumeUsdlRaw"], raw["sellVolumeUsdlRaw"]), 1_000_000)
           )

    assert History.candles([put_in(raw, ["low", "denominator"], "0")], pool) == []
    assert History.candles(rows, "other") == []
  end

  test "derived buckets keep first open, extrema and last close, and cap from the newest end" do
    rows = for i <- 0..519, do: %{t: i * 60, o: "#{i}", h: "#{i + 1}", l: "#{i - 1}", c: "#{i + 1}", v: nil}
    newest = Explorer.Market.TokenFigures.Ranges.select(rows, 0, 32_000, 60)
    assert length(newest) == 500
    assert hd(newest).t == 1200
    assert List.last(newest).t == 519 * 60

    assert [%{t: 0, o: "0", h: "5", l: "-1", c: "5", v: nil}] =
             Explorer.Market.TokenFigures.Ranges.select(rows, 0, 0, 300)
  end
end
