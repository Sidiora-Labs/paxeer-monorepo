defmodule Explorer.Market.TokenFigures.Launchpad do
  @moduledoc false
  alias Explorer.HttpClient
  alias Explorer.Market.TokenFigures
  alias Explorer.Market.TokenFigures.Catalog
  import Explorer.Market.TokenFigures.Values

  @usdl "0x85fcd13735f4309833a503ee804ea32395851479"
  @options [timeout: 1_000, recv_timeout: 2_500]

  def request(url, class, body \\ nil) do
    with :ok <- GenServer.call(TokenFigures, {:permit, :launchpad, class}) do
      result =
        if body do
          HttpClient.post(url, Jason.encode!(body), [{"content-type", "application/json"}], @options)
        else
          HttpClient.get(url, [], @options)
        end

      case result do
        {:ok, %{status_code: 200, body: json}} ->
          Jason.decode(json)

        {:ok, %{status_code: 429} = response} ->
          seconds =
            Enum.find_value(response[:headers] || [], fn {k, v} ->
              if String.downcase(k) == "retry-after", do: retry_after(v)
            end)

          GenServer.call(TokenFigures, {:pause, seconds})

        _ ->
          :error
      end
    end
  end

  defp retry_after(value) do
    integer(value) ||
      case :httpd_util.convert_request_date(String.to_charlist(value)) do
        :bad_date ->
          nil

        date ->
          :calendar.datetime_to_gregorian_seconds(date) -
            :calendar.datetime_to_gregorian_seconds(:calendar.universal_time())
      end
  rescue
    _ -> nil
  end

  def pages(url, class), do: pages(url, class, [], [], nil)
  defp pages(_, _, _, seen, _) when length(seen) >= 10, do: :error

  defp pages(url, class, acc, seen, watermark) do
    path =
      case seen do
        [] -> url
        [cursor | _] -> url <> "&" <> URI.encode_query(cursor: cursor)
      end

    with {:ok, %{"data" => %{"items" => items}} = response} when is_list(items) <- request(path, class) do
      watermark = watermark || response["watermark"]
      acc = [items | acc]
      cursor = response["nextCursor"]

      cond do
        cursor in [nil, ""] -> {:ok, Enum.concat(Enum.reverse(acc)), watermark}
        not is_binary(cursor) or cursor in seen -> :error
        true -> pages(url, class, acc, [cursor | seen], watermark)
      end
    else
      :busy -> :busy
      _ -> :error
    end
  end

  def refresh(base) do
    with {:ok, rows, watermark} <- pages(base <> "/v2/pools?sort=new&limit=100", :stats) do
      current = Catalog.current?(watermark)
      pools = rows |> unique("poolAddress") |> unique("tokenAddress")
      results = pools |> Enum.chunk_every(50) |> Enum.map(&batch(base, &1, current, watermark))
      valid = Enum.filter(results, &is_list/1)

      cond do
        valid == [] && results != [] -> :error
        true -> {:ok, Map.new(Enum.concat(valid))}
      end
    end
  end

  defp unique(rows, key) do
    rows
    |> Enum.filter(fn
      %{} = row ->
        row["quarantined"] != true and row["duplicate"] != true and row["quality"] not in ["quarantined", "duplicate"] and
          get_in(row, ["watermark", "integrity"]) != "quarantined" and is_binary(row[key])

      _ ->
        false
    end)
    |> Enum.group_by(&String.downcase(&1[key]))
    |> Enum.flat_map(fn
      {_, [row]} -> [Map.update!(row, key, &String.downcase/1)]
      _ -> []
    end)
  end

  defp batch(base, pools, current, watermark) do
    requested = Map.new(pools, &{&1["poolAddress"], &1})
    body = %{poolAddresses: Map.keys(requested)}

    case request(base <> "/v2/pools/stats:batch", :stats, body) do
      {:ok, %{"data" => %{"items" => rows} = data}} when is_list(rows) ->
        for row <- unique(rows, "poolAddress"),
            id = row["poolAddress"],
            pool = requested[id],
            id not in (data["missing"] || []),
            token = pool["tokenAddress"],
            Regex.match?(~r/^0x[0-9a-f]{40}$/, token),
            Regex.match?(~r/^0x[0-9a-f]{40}$/, id),
            price = integer(row["spotPriceWad"]),
            price >= 0,
            is_integer(unix(get_in(row, ["watermark", "observedAt"]))),
            is_integer(unix(row["windowEnd"])) do
          {token,
           %{
             id: id,
             created: unix(pool["createdAt"]),
             stats: row,
             usd: pool["quoteAssetDecimals"] == 6 and String.downcase(pool["quoteAssetAddress"] || "") == @usdl,
             observed: current && unix(watermark["observedAt"]),
             position: {id, row["sourceUpperPosition"] || row["watermark"]["height"]}
           }}
        end

      _ ->
        :error
    end
  end

  def figures(%{stats: s} = pool, token) do
    ending = unix(s["windowEnd"])
    current = pool.observed && ending
    quiet = current && pool.observed - ending > 86_400
    verified = s["supplyValuationQuality"] == "verified"

    %{
      created_at: pool.created || token.created_at,
      price_usd: scaled(s["spotPriceWad"], 18),
      price_source: "launchpad",
      observed_at: pool[:seen],
      stored_price_usd: nil,
      updated_at: if(quiet, do: pool.observed, else: unix(s["watermark"]["observedAt"])),
      change_1h: if(current, do: change_bps(s, quiet, "1h", "1h")),
      change_24h: if(current, do: change_bps(s, quiet, "24h", "")),
      market_cap_usd: if(verified, do: scaled(s["circulatingMarketCapUsdlRaw"], 6)),
      fdv_usd: if(verified, do: scaled(s["totalSupplyValuationUsdlRaw"], 6)),
      liquidity_usd: scaled(s["realUsdlBalanceRaw"], 6),
      total_supply: token.total_supply || scaled(s["totalSupplyRaw"], token.decimals),
      circulating_supply: scaled(s["circulatingSupplyRaw"], token.decimals),
      volume_24h_usd: if(current, do: if(quiet, do: "0", else: scaled(s["volume24hRaw"], 6))),
      trades_24h: if(current, do: if(quiet, do: 0, else: integer(s["txCount24h"])))
    }
  end

  defp change_bps(s, quiet, interval, suffix) do
    if s["changeBaselineQuality" <> suffix] == "complete" do
      if quiet, do: "0", else: scaled(s["priceChangeBps" <> interval], 2)
    end
  end

  def metadata(base, address) do
    with {:ok, %{"data" => %{"description" => _} = data}} <-
           request(base <> "/v2/tokens/" <> address <> "/metadata", :detail) do
      {:ok, profile(data)}
    else
      _ -> :error
    end
  end

  def profile(data) do
    text = (data["description"] || "") |> String.replace(~r/\p{Cc}/u, "") |> String.trim() |> String.slice(0, 1000)

    links =
      Enum.reduce(data["socialLinks"] || [], %{}, fn
        %{"url" => url}, acc when is_binary(url) ->
          case URI.new(url) do
            {:ok, %URI{scheme: "https", userinfo: nil, host: host}} when is_binary(host) and host != "" ->
              host = String.downcase(host)
              if Regex.match?(~r/^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/, host), do: Map.put_new(acc, kind(host), url), else: acc

            _ ->
              acc
          end

        _, acc ->
          acc
      end)

    full = Map.merge(%{website: nil, x: nil, telegram: nil, docs: nil}, links)
    %{about: if(text != "", do: text), links: full}
  end

  defp kind(host) do
    cond do
      host in ["x.com", "twitter.com"] -> :x
      host in ["t.me", "telegram.me"] -> :telegram
      String.starts_with?(host, "docs.") or host == "gitbook.io" or String.ends_with?(host, ".gitbook.io") -> :docs
      true -> :website
    end
  end
end
