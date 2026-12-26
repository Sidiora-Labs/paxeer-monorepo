defmodule Explorer.Chain.PaxeerX.PriceCounters do
  @moduledoc """
  Independent background jobs for price statistics and the one-time feeder backfill.
  A committed cursor covers every submission through (height, position, hash).
  Imports maintain that prefix while the next page is still pending.
  """

  use GenServer
  require Logger

  alias Explorer.Chain.PaxeerX.PriceFeed
  alias Explorer.Chain.Transaction.History.{TodayStats, TransactionStatsBackfill}
  alias Explorer.Repo

  @batch 10_000

  def child_spec(job), do: %{id: {__MODULE__, job}, start: {__MODULE__, :start_link, [job]}}
  def start_link(job), do: GenServer.start_link(__MODULE__, job)

  @impl true
  def init(job) do
    send(self(), :run)
    {:ok, job}
  end

  @impl true
  def handle_info(:run, job) do
    case run(job) do
      :done -> :ok
      delay -> Process.send_after(self(), :run, delay)
    end

    {:noreply, job}
  rescue
    error ->
      Logger.warning("Price counter #{job} failed: #{Exception.message(error)}")
      Process.send_after(self(), :run, 5_000)
      {:noreply, job}
  end

  defp run(:today) do
    case TodayStats.renew() do
      :busy -> 5_000
      _ -> 60_000 - rem(System.system_time(:millisecond), 60_000)
    end
  end

  defp run(:transaction_history) do
    case TransactionStatsBackfill.step() do
      :done -> :done
      :more -> 1_000
    end
  end

  defp run(:daily) do
    PriceFeed.refresh_update_count_24h()
    Application.fetch_env!(:explorer, PriceFeed) |> Keyword.fetch!(:update_count_24h_cache_period)
  end

  defp run(:feeders) do
    case step() do
      :done -> :done
      :more -> 25
    end
  end

  @doc "Advance at most one page. A failed transaction leaves the previous page intact."
  def step(limit \\ @batch) when limit in 1..@batch do
    {:ok, result} =
      Repo.transaction(fn ->
        Repo.query!("SET LOCAL statement_timeout = '1500ms'")
        Repo.query!("SET LOCAL lock_timeout = '250ms'")

        case Repo.query!(
               "SELECT height, position, submission FROM paxeer_x_feeder_progress WHERE NOT complete FOR UPDATE"
             ).rows do
          [] -> :done
          [[height, position, hash]] -> advance(height, position, hash, limit)
        end
      end)

    result
  end

  # Keep the page on the existing height/index index even when the hash breaks
  # a tie. Probe the canonical height index once per block instead of hashing
  # the entire blocks table. Advance past forks too.
  defp advance(height, position, hash, limit) do
    %{rows: [[complete]]} =
      Repo.query!(
        """
        WITH page AS MATERIALIZED (
          SELECT block_number, index, hash, block_hash, feeder_hash
          FROM paxeer_x_price_updates
          WHERE (block_number, index) >= ($1, $2)
            AND (block_number, index, hash) > ($1, $2, $3)
          ORDER BY block_number, index, hash LIMIT $4
        ), added AS (
          INSERT INTO paxeer_x_feeder_counts AS counts
          SELECT p.feeder_hash, count(*) FROM page p
          JOIN LATERAL (
            SELECT hash FROM blocks WHERE number = p.block_number AND consensus LIMIT 1
          ) b ON b.hash = p.block_hash
          GROUP BY p.feeder_hash ORDER BY p.feeder_hash
          ON CONFLICT (feeder_hash) DO UPDATE SET submissions = counts.submissions + EXCLUDED.submissions
        )
        UPDATE paxeer_x_feeder_progress SET
          (height, position, submission) = (
            SELECT * FROM (SELECT block_number, index, hash FROM page UNION ALL SELECT $1, $2, $3) AS keys
            ORDER BY block_number DESC, index DESC, hash DESC LIMIT 1
          ),
          complete = (SELECT count(*) FROM page) < $4
        RETURNING complete
        """,
        [height, position, hash, limit]
      )

    if complete, do: :done, else: :more
  end
end
