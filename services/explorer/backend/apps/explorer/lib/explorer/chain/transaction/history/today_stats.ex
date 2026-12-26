defmodule Explorer.Chain.Transaction.History.TodayStats do
  @moduledoc """
  One shared snapshot per UTC day, independent of the historian's placeholder.
  Readers see either the last committed snapshot for this date or unknown counts.
  """

  alias Explorer.Repo

  @doc "Read a single row, including during a renewal or a worker restart."
  def current(date \\ Date.utc_today()) do
    case Repo.replica().query!(
           "SELECT evm_transactions, price_submissions, gas_used FROM transaction_day_snapshots WHERE date = $1",
           [date]
         ).rows do
      [[evm, submissions, gas]] ->
        %{
          date: date,
          transactions: evm + submissions,
          evm_transactions: evm,
          price_submissions: submissions,
          gas_used: gas
        }

      [] ->
        # No snapshot means the counter has not completed its first pass yet.
        %{date: date, transactions: nil, evm_transactions: nil, price_submissions: nil, gas_used: nil}
    end
  end

  @doc "Only one replica counts a given UTC minute, even with staggered starts."
  def renew(now \\ DateTime.utc_now()) do
    date = DateTime.to_date(now)
    minute = now.hour * 60 + now.minute

    {:ok, result} =
      Repo.transaction(
        fn ->
          # Cancel on the server before the connection's checkout deadline.
          Repo.query!("SET LOCAL statement_timeout = '25s'")

          cond do
            Repo.query!("SELECT pg_try_advisory_xact_lock(hashtext('transaction_day_snapshots'))").rows != [[true]] ->
              :busy

            fresh?(date, minute) ->
              :fresh

            true ->
              write_snapshot(date, minute)
              :updated
          end
        end,
        timeout: 30_000
      )

    result
  rescue
    error in Postgrex.Error ->
      if error.postgres[:code] == :query_canceled, do: :timeout, else: reraise(error, __STACKTRACE__)
  end

  defp fresh?(date, minute) do
    Repo.query!("SELECT 1 FROM transaction_day_snapshots WHERE date = $1 AND minute >= $2", [date, minute]).rows != []
  end

  # Aggregate each side separately to avoid multiplying transactions by submissions.
  # Bound both height indexes to the day, then check canonical hashes to exclude forks.
  defp write_snapshot(date, minute) do
    Repo.query!(
      """
      INSERT INTO transaction_day_snapshots (date, minute, evm_transactions, price_submissions, gas_used)
      WITH day_blocks AS MATERIALIZED (
        SELECT number, hash FROM blocks
        WHERE consensus AND timestamp >= $1::date::timestamp
          AND timestamp < ($1::date + 1)::timestamp
      ), heights AS (
        SELECT min(number) AS first, max(number) AS last FROM day_blocks
      ), evm AS (
        SELECT count(*) AS n, coalesce(sum(t.gas_used), 0) AS gas
        FROM transactions t JOIN day_blocks b ON b.hash = t.block_hash
        WHERE t.block_number BETWEEN (SELECT first FROM heights) AND (SELECT last FROM heights)
      ), submissions AS (
        SELECT count(*) AS n
        FROM paxeer_x_price_updates p JOIN day_blocks b ON b.hash = p.block_hash
        WHERE p.block_number BETWEEN (SELECT first FROM heights) AND (SELECT last FROM heights)
      )
      SELECT $1::date, $2, evm.n, submissions.n, evm.gas
      FROM evm CROSS JOIN submissions
      ON CONFLICT (date) DO UPDATE SET
        minute = EXCLUDED.minute, evm_transactions = EXCLUDED.evm_transactions,
        price_submissions = EXCLUDED.price_submissions, gas_used = EXCLUDED.gas_used
      """,
      [date, minute],
      timeout: 30_000
    )
  end
end
