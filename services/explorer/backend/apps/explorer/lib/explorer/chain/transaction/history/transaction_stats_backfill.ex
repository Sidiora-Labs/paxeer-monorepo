defmodule Explorer.Chain.Transaction.History.TransactionStatsBackfill do
  @moduledoc """
  Walk closed days newest first, one per transaction. With EVM history intact,
  only a positive excess over canonical EVM transactions proves the old total
  included submissions. Equality cannot distinguish a true zero from EVM-only
  accounting. Retention does not affect this comparison.
  """

  alias Explorer.Chain.Cache.Counters.LastFetchedCounter
  alias Explorer.Repo

  @cursor "transaction_stats_price_submissions_before"

  @doc "Commit the cursor even for an ambiguous day so it cannot stall older rows."
  def step do
    {:ok, result} =
      Repo.transaction(
        fn ->
          if Repo.query!("SELECT pg_try_advisory_xact_lock(hashtext($1))", [@cursor]).rows == [[true]] do
            advance()
          else
            :more
          end
        end,
        timeout: 30_000
      )

    result
  end

  defp advance do
    before =
      case LastFetchedCounter.get(@cursor, nullable: true) do
        nil -> Date.utc_today()
        value -> Date.from_gregorian_days(Decimal.to_integer(value))
      end

    case Repo.query!(
           """
           SELECT date, number_of_transactions FROM transaction_stats
           WHERE date < $1 AND price_submissions_count IS NULL AND number_of_transactions > 0
           ORDER BY date DESC LIMIT 1
           """,
           [before]
         ).rows do
      [] ->
        :done

      [[date, total]] ->
        fill(date, total)
        {:ok, _} = LastFetchedCounter.upsert(%{counter_type: @cursor, value: Date.to_gregorian_days(date)})
        :more
    end
  end

  defp fill(date, total) do
    Repo.query!(
      """
      WITH canonical AS (
        SELECT sum(t.n) AS evm
        FROM blocks b
        CROSS JOIN LATERAL (SELECT count(*) AS n FROM transactions WHERE block_hash = b.hash) t
        WHERE b.consensus AND b.timestamp >= $1::date::timestamp
          AND b.timestamp < ($1::date + 1)::timestamp
      )
      UPDATE transaction_stats SET price_submissions_count = number_of_transactions - canonical.evm
      FROM canonical
      WHERE date = $1 AND number_of_transactions = $2 AND price_submissions_count IS NULL
        AND number_of_transactions > canonical.evm
      """,
      [date, total],
      timeout: 30_000
    )
  end
end
