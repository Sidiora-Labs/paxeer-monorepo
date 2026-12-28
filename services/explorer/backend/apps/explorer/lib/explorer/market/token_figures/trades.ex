defmodule Explorer.Market.TokenFigures.Trades do
  @moduledoc false
  import Ecto.Query
  import Explorer.Market.TokenFigures.Values
  alias Explorer.Chain
  alias Explorer.Chain.{Block, Hash}
  alias Explorer.Market.TokenFigures.Launchpad

  def load(base, pool) do
    with {:ok, %{"data" => %{"items" => rows}}} when is_list(rows) <-
           Launchpad.request(base <> "/v2/pools/" <> pool.id <> "/trades?limit=50", :detail) do
      items =
        for %{"position" => pos} = row <- rows,
            String.downcase(row["poolAddress"] || "") == pool.id,
            row["side"] in ["buy", "sell"],
            row["quarantined"] != true,
            row["duplicate"] != true,
            {:ok, hash} <- [Hash.Full.cast(pos["blockHash"])],
            height = integer(pos["height"]),
            log = integer(pos["logIndex"]),
            is_binary(pos["transactionHash"]) do
          %{
            key: {height, hash},
            order: {height, integer(pos["transactionIndex"]), log},
            trader: row["sender"],
            tx_hash: pos["transactionHash"],
            side: row["side"],
            raw: row["tokenAmountRaw"],
            value_usd: scaled(row["usdlAmountRaw"], 6)
          }
        end

      items = items |> Enum.sort_by(& &1.order, :desc) |> Enum.uniq_by(& &1.order)
      {:ok, %{rows: items, position: pool.position}}
    else
      _ -> :error
    end
  end

  def block_times(items) do
    hashes = items |> Enum.map(&elem(&1.key, 1)) |> Enum.uniq()
    query = from(b in Block, where: b.hash in ^hashes, select: {b.number, b.hash, b.timestamp})
    times = Chain.select_repo(api?: true).all(query)
    {:ok, Map.new(times, fn {height, hash, time} -> {{height, hash}, unix(time)} end)}
  end

  def render(items, times, decimals) do
    Enum.map(items, fn row ->
      amount = scaled(row.raw, decimals)

      %{
        t: times[row.key],
        side: row.side,
        amount: amount,
        price_usd: ratio(row.value_usd, amount),
        value_usd: row.value_usd,
        tx_hash: row.tx_hash,
        trader: row.trader
      }
    end)
  end
end
