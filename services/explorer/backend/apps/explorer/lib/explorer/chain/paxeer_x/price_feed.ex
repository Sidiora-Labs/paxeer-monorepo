defmodule Explorer.Chain.PaxeerX.PriceFeed do
  @moduledoc """
  Reads and writes native price-feed submissions.

  Reads return only submissions of consensus blocks, newest first by
  `(block_number, index)`, with their observations preloaded in market order. Paging is
  keyset paging on `Explorer.PagingOptions`: `key` is the `{block_number, index}` of the
  last item already shown, or `nil` for the first page.

  Writes replace a whole block at a time: `replace_block_updates/2` deletes the updates
  stored for the block's height, inserts the ones just read and marks the height scanned
  in one transaction, so rescanning a refetched block leaves no stale row behind.

  Scanned heights are compacted behind a watermark: `compact_scanned_blocks/2` advances
  the height through which every height has a scanned row and deletes the plain scanned
  rows at or below it, so catch-up reads only the heights above the watermark and the
  table holds the recent heights and the unscannable ones. `delete_expired_updates/2`
  deletes the oldest submissions, with their observations, once they are older than the
  retention period.

  Submissions are the chain's native transactions, so they count as transactions of their
  block: `block_update_counts/1` gives each block's share and `total_update_count/0` the
  number ever stored. The total is a counter `replace_block_updates/2` moves by the
  submissions it adds and removes, so retention leaves it untouched.
  """

  import Ecto.Query

  alias Explorer.Chain.{Block, Hash}
  alias Explorer.Chain.Cache.Counters.{AddressActivity, Helper, LastFetchedCounter}
  alias Explorer.Chain.PaxeerX.{PriceFeedScannedBlock, PriceGate, PriceMarket, PriceObservation, PriceUpdate}
  alias Explorer.{Chain, PagingOptions, Repo}

  @default_page_size 50
  @total_update_counter "paxeer_x_price_update_total"
  @last_successful_scan_counter "paxeer_x_price_feed_last_successful_scan"
  @day_counter "paxeer_x_price_updates_24h"

  @type filters :: [feeder: Hash.Address.t() | nil, market_id: non_neg_integer() | nil]

  @doc """
  A page of submissions, optionally only those of one feeder or carrying one market.
  """
  @spec list_updates(PagingOptions.t(), filters()) :: [PriceUpdate.t()]
  def list_updates(%PagingOptions{} = paging_options, filters \\ []) do
    PriceGate.read(fn ->
      paging_options
      |> list_updates_query(filters)
      |> preload_observations()
      |> Repo.replica().all()
    end)
  end

  @doc false
  def list_updates_query(%PagingOptions{} = paging_options, filters \\ []) do
    consensus_updates_query()
    |> filter_feeder(filters[:feeder])
    |> filter_market(filters[:market_id])
    |> page_updates(paging_options)
    |> limit(^page_size(paging_options))
  end

  @doc "Canonical submissions, with the bounded fallback only until backfill completes."
  def feeder_count(%Hash{bytes: bytes} = feeder, fallback_limit \\ 51) do
    case PriceGate.read(fn ->
           Repo.replica().query!(
             """
             SELECT coalesce(c.submissions, 0)
             FROM paxeer_x_feeder_progress p
             LEFT JOIN paxeer_x_feeder_counts c ON c.feeder_hash = $1
             WHERE p.complete
             """,
             [bytes]
           ).rows
         end) do
      [[count]] -> count
      [] -> min(bounded_feeder_count(feeder), fallback_limit)
    end
  end

  defp bounded_feeder_count(feeder) do
    AddressActivity.fetch({:feeder, feeder}, fn ->
      candidates =
        from(u in PriceUpdate,
          where: u.feeder_hash == ^feeder,
          order_by: [desc: u.block_number, desc: u.index],
          limit: 102,
          select: %{block_hash: u.block_hash}
        )

      PriceGate.read(fn ->
        from(u in subquery(candidates),
          join: b in Block,
          on: b.hash == u.block_hash and b.consensus,
          select: count()
        )
        |> Repo.replica().one(timeout: 500)
        |> min(51)
      end)
    end)
  end

  @doc "Page a sender's submissions in ascending block order."
  def ascending_updates(feeder, %PagingOptions{key: key} = paging) do
    query =
      consensus_updates_query()
      |> filter_feeder(feeder)
      |> reverse_order()

    query =
      case key do
        {number, index} ->
          where(query, [u], u.block_number >= ^number and (u.block_number > ^number or u.index > ^index))

        nil ->
          query
      end

    PriceGate.read(fn ->
      query |> limit(^page_size(paging)) |> preload_observations() |> Repo.replica().all()
    end)
  end

  @doc """
  The submission with the given hash, or `nil`.
  """
  @spec update_by_hash(Hash.Full.t() | String.t()) :: PriceUpdate.t() | nil
  def update_by_hash(hash) do
    case Hash.Full.cast(hash) do
      {:ok, hash} ->
        PriceGate.read(fn ->
          hash
          |> update_by_hash_query()
          |> preload_observations()
          |> Repo.replica().one()
        end)

      :error ->
        nil
    end
  end

  @doc false
  def update_by_hash_query(%Hash{} = hash), do: where(consensus_updates_query(), [update], update.hash == ^hash)

  @doc """
  Every known market in id order with its latest consensus observation and that
  observation's submission preloaded, or `nil` when the market has none.

  Each market reads only its newest observations through the `(market_id, block_number
  desc)` index, so the cost follows the number of markets, not the stored history.
  """
  @spec latest_per_market() :: [{PriceMarket.t(), PriceObservation.t() | nil}]
  def latest_per_market do
    PriceGate.read(fn ->
      rows = Repo.replica().all(latest_per_market_query())

      latest =
        rows
        |> Enum.flat_map(fn
          {_market, %PriceObservation{update_hash: %Hash{}} = observation} -> [observation]
          _ -> []
        end)
        |> Repo.replica().preload(:update)
        |> Map.new(&{&1.market_id, &1})

      Enum.map(rows, fn {market, _} -> {market, Map.get(latest, market.market_id)} end)
    end)
  end

  @doc false
  def latest_per_market_query do
    newest =
      accepted_observations()
      |> where([observation], observation.market_id == parent_as(:market).market_id)
      |> limit(1)

    from(market in PriceMarket,
      as: :market,
      left_lateral_join: newest in subquery(newest),
      on: true,
      order_by: [asc: market.market_id],
      select: {market, newest}
    )
  end

  @doc """
  A page of one market's observations, newest first, each with its submission preloaded.
  Paging walks the `(market_id, block_number desc)` index: `key` is the
  `{block_number, index}` of the last item shown.
  """
  @spec market_updates(non_neg_integer(), PagingOptions.t()) :: [PriceObservation.t()]
  def market_updates(market_id, %PagingOptions{} = paging_options) when is_integer(market_id) do
    PriceGate.read(
      fn ->
        market_updates_query(market_id, paging_options)
        |> Repo.replica().all()
      end,
      if(paging_options.key, do: :history, else: :reader)
    )
  end

  @doc false
  def market_updates_query(market_id, %PagingOptions{} = paging_options) do
    accepted_observations()
    |> where([observation], observation.market_id == ^market_id)
    |> page_observations(paging_options)
    |> limit(^page_size(paging_options))
    |> preload([_, update], update: update)
  end

  # Keep the ordered market range on the outside of the nested loop.
  # OFFSET 0 prevents flattening the correlated lookup into a bulk join.
  # Limit only after checking consensus and the cursor's within-block tie.
  defp accepted_observations do
    submission =
      from(update in PriceUpdate,
        join: block in Block,
        on: block.hash == update.block_hash and block.consensus,
        where: update.hash == parent_as(:observation).update_hash and update.status == 1,
        offset: 0
      )

    from(observation in PriceObservation,
      as: :observation,
      inner_lateral_join: update in subquery(submission),
      on: true,
      where: observation.accepted == true,
      order_by: [desc: observation.block_number, desc: update.index]
    )
  end

  @doc """
  The submissions of the given heights, newest first.
  """
  @spec updates_in_blocks([non_neg_integer()]) :: [PriceUpdate.t()]
  def updates_in_blocks(block_numbers) when is_list(block_numbers) do
    PriceGate.read(fn ->
      block_numbers
      |> updates_in_blocks_query()
      |> preload_observations()
      |> Repo.replica().all()
    end)
  end

  @doc false
  def updates_in_blocks_query(block_numbers),
    do: where(consensus_updates_query(), [update], update.block_number in ^block_numbers)

  @doc """
  The submissions of one height in transaction order, newest first.
  """
  @spec block_updates(non_neg_integer()) :: [PriceUpdate.t()]
  def block_updates(block_number) when is_integer(block_number), do: updates_in_blocks([block_number])

  @spec block_update_hashes(non_neg_integer()) :: [String.t()]
  def block_update_hashes(block_number) when is_integer(block_number) do
    from(update in PriceUpdate, where: update.block_number == ^block_number, select: update.hash)
    |> Repo.all()
    |> Enum.map(&to_string/1)
  end

  @doc """
  Stores the submissions read for one consensus block and marks its height scanned.

  `updates` are the maps `Explorer.PaxeerX.CosmosRest.block_price_updates/3` returns.
  """
  @spec replace_block_updates(Block.t(), [map()]) :: {:ok, non_neg_integer()} | {:error, term()}
  def replace_block_updates(%Block{number: number, hash: block_hash, timestamp: timestamp}, updates) do
    now = DateTime.utc_now()

    updates = Enum.map(updates, &cast_hashes/1)

    update_rows =
      Enum.map(updates, fn update ->
        update
        |> Map.take(~w(hash index feeder_hash feeder_bech32 status gas_used gas_wanted)a)
        |> Map.merge(%{
          block_number: number,
          block_hash: block_hash,
          observation_count: length(update.observations),
          timestamp: timestamp,
          inserted_at: now,
          updated_at: now
        })
      end)

    observation_rows =
      Enum.flat_map(updates, fn update ->
        Enum.map(update.observations, &Map.merge(&1, %{update_hash: update.hash, block_number: number}))
      end)

    PriceGate.write(fn ->
      Repo.transaction(fn ->
        Repo.query!("SELECT pg_advisory_xact_lock(hashtextextended('paxeer_x_price_updates', 0))")
        {deleted, _} = Repo.delete_all(from(update in PriceUpdate, where: update.block_number == ^number))
        {count, _} = Repo.insert_all(PriceUpdate, update_rows)
        Repo.insert_all(PriceObservation, observation_rows)

        mark_scanned(number, "scanned", nil)
        add_to_total_update_count(count - deleted)

        count
      end)
    end)
  end

  defp add_to_total_update_count(0), do: :ok

  defp add_to_total_update_count(delta) do
    {updated, _} =
      Repo.update_all(
        from(counter in LastFetchedCounter, where: counter.counter_type == @total_update_counter),
        inc: [value: delta]
      )

    if updated == 0 do
      seed = Repo.aggregate(PriceUpdate, :count)

      %LastFetchedCounter{}
      |> LastFetchedCounter.changeset(%{counter_type: @total_update_counter, value: seed})
      |> Repo.insert!(on_conflict: [inc: [value: delta]], conflict_target: :counter_type)
    end

    :ok
  end

  @doc """
  Records that the height could not be scanned: `"unavailable"` when the nodes no longer
  serve it, `"failed"` when its scan kept failing. Catch-up skips an unavailable height
  and scans a failed one again; a refetch scans either again.
  """
  @spec mark_unscannable(non_neg_integer(), String.t(), String.t()) :: :ok
  def mark_unscannable(number, status, error) when status in ["unavailable", "failed"] do
    mark_scanned(number, status, error)
    :ok
  end

  defp mark_scanned(number, status, error) do
    Repo.insert_all(PriceFeedScannedBlock, [%{block_number: number, status: status, error: error}],
      on_conflict:
        from(scanned in PriceFeedScannedBlock,
          update: [set: [status: fragment("EXCLUDED.status"), error: fragment("EXCLUDED.error")]],
          where: scanned.status != "scanned"
        ),
      conflict_target: :block_number
    )
  end

  @doc """
  Inserts or refreshes market rows from `%{market_id, symbol, chainflow_symbol}` maps.
  """
  @spec upsert_markets([map()]) :: non_neg_integer()
  def upsert_markets(markets) do
    now = DateTime.utc_now()
    rows = Enum.map(markets, &Map.put(Map.take(&1, ~w(market_id symbol chainflow_symbol)a), :refreshed_at, now))

    {count, _} =
      Repo.insert_all(PriceMarket, rows,
        on_conflict: {:replace, [:symbol, :chainflow_symbol, :refreshed_at]},
        conflict_target: :market_id
      )

    count
  end

  @doc """
  When the market list was last refreshed, or `nil` before the first refresh.
  """
  @spec markets_refreshed_at() :: DateTime.t() | nil
  def markets_refreshed_at, do: Repo.one(from(market in PriceMarket, select: max(market.refreshed_at)))

  @doc """
  The market ids among `market_ids` that have no market row.
  """
  @spec unknown_market_ids([non_neg_integer()]) :: [non_neg_integer()]
  def unknown_market_ids(market_ids) do
    known = Repo.all(from(market in PriceMarket, where: market.market_id in ^market_ids, select: market.market_id))
    Enum.uniq(market_ids) -- known
  end

  @doc """
  Reduces over the consensus block heights at or above `start_block` whose scan failed,
  wherever the scanned watermark is, and then over those that have not been scanned yet,
  each lowest first. Only the heights above the scanned watermark are read for the
  latter.
  """
  @spec stream_unscanned_block_numbers(acc, (non_neg_integer(), acc -> acc), non_neg_integer()) :: {:ok, acc}
        when acc: term()
  def stream_unscanned_block_numbers(initial, reducer, start_block) when is_function(reducer, 2) do
    {:ok, acc} = start_block |> failed_block_numbers_query() |> Repo.stream_reduce(initial, reducer)

    start_block
    |> scanned_through()
    |> Kernel.+(1)
    |> unscanned_block_numbers_query()
    |> Repo.stream_reduce(acc, reducer)
  end

  @doc false
  def failed_block_numbers_query(start_block) do
    from(scanned in PriceFeedScannedBlock,
      inner_join: block in Block,
      on: block.number == scanned.block_number and block.consensus == true,
      where: scanned.status == "failed" and scanned.block_number >= ^start_block,
      order_by: [asc: scanned.block_number],
      select: scanned.block_number
    )
  end

  @doc false
  def unscanned_block_numbers_query(from_block) do
    from(block in Block,
      left_join: scanned in PriceFeedScannedBlock,
      on: scanned.block_number == block.number and scanned.block_number >= ^from_block,
      where: block.consensus == true and block.number >= ^from_block and is_nil(scanned.block_number),
      order_by: [asc: block.number],
      select: block.number
    )
  end

  @doc """
  The height through which every height from `start_block` on has a scanned row, or
  `start_block - 1` before the first compaction. The watermark is kept per start block,
  so a changed start block is scanned from its own start.
  """
  @spec scanned_through(non_neg_integer()) :: integer()
  def scanned_through(start_block) do
    case LastFetchedCounter.get(scanned_through_counter(start_block), nullable: true) do
      nil -> start_block - 1
      value -> max(Decimal.to_integer(value), start_block - 1)
    end
  end

  @doc """
  Advances the scanned watermark over the next at most `batch_size` contiguous heights
  that have a scanned row, and deletes all rows at or below the watermark whose status is
  `"scanned"`; unavailable and failed rows stay for a rescan. Returns the new watermark.
  """
  @spec compact_scanned_blocks(non_neg_integer(), pos_integer()) :: integer()
  def compact_scanned_blocks(start_block, batch_size) when is_integer(batch_size) and batch_size > 0 do
    {:ok, stored_through} =
      Repo.transaction(fn ->
        Repo.query!("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [scanned_through_counter(start_block)])
        through = scanned_through(start_block)
        new_through = Repo.one(contiguous_scanned_query(through, batch_size)) || through
        stored_through = advance_scanned_through(start_block, new_through)

        retain_successful_scan(stored_through)

        Repo.delete_all(
          from(scanned in PriceFeedScannedBlock,
            where: scanned.block_number <= ^stored_through and scanned.status == "scanned"
          )
        )

        stored_through
      end)

    stored_through
  end

  defp retain_successful_scan(through) do
    latest_success =
      Repo.one(
        from(scanned in PriceFeedScannedBlock,
          where: scanned.status == "scanned" and scanned.block_number <= ^through,
          select: max(scanned.block_number)
        )
      )

    if latest_success do
      on_conflict =
        from(counter in LastFetchedCounter,
          update: [set: [value: fragment("GREATEST(?, EXCLUDED.value)", counter.value)]]
        )

      %LastFetchedCounter{}
      |> LastFetchedCounter.changeset(%{counter_type: @last_successful_scan_counter, value: latest_success})
      |> Repo.insert!(on_conflict: on_conflict, conflict_target: :counter_type)
    end
  end

  @doc false
  @spec advance_scanned_through(non_neg_integer(), integer()) :: integer()
  def advance_scanned_through(start_block, new_through) do
    on_conflict =
      from(counter in LastFetchedCounter,
        update: [set: [value: fragment("GREATEST(?, EXCLUDED.value)", counter.value)]]
      )

    counter =
      %LastFetchedCounter{}
      |> LastFetchedCounter.changeset(%{counter_type: scanned_through_counter(start_block), value: new_through})
      |> Repo.insert!(on_conflict: on_conflict, conflict_target: :counter_type, returning: true)

    Decimal.to_integer(counter.value)
  end

  @doc false
  def contiguous_scanned_query(through, batch_size) do
    next =
      from(scanned in PriceFeedScannedBlock,
        where: scanned.block_number > ^through,
        order_by: [asc: scanned.block_number],
        limit: ^batch_size,
        select: %{block_number: scanned.block_number}
      )

    numbered =
      from(scanned in subquery(next),
        select: %{
          block_number: scanned.block_number,
          gap: scanned.block_number - over(row_number(), order_by: scanned.block_number)
        }
      )

    from(scanned in subquery(numbered), where: scanned.gap == ^through, select: max(scanned.block_number))
  end

  defp scanned_through_counter(start_block), do: "paxeer_x_price_feed_scanned_through_#{start_block}"

  @doc """
  Deletes, oldest first, at most `batch_size` submissions whose block is older than
  `retention_days` days, with their observations, keeping each market's newest consensus
  observation and every incomplete acceptance replay job's source submissions.
  Returns how many were deleted; fewer than `batch_size` means nothing
  older eligible for deletion is left.
  """
  @spec delete_expired_updates(pos_integer(), pos_integer()) :: non_neg_integer()
  def delete_expired_updates(retention_days, batch_size)
      when is_integer(retention_days) and retention_days > 0 and is_integer(batch_size) and batch_size > 0 do
    cutoff = DateTime.add(DateTime.utc_now(), -retention_days * 86_400, :second)

    hashes =
      batch_size
      |> oldest_updates_query()
      |> where([update], update.timestamp < ^cutoff)
      |> Repo.all()
      |> Enum.map(fn {hash, _timestamp} -> hash end)

    case hashes do
      [] ->
        0

      hashes ->
        incomplete_replay_job = incomplete_replay_job_query()

        {count, _} =
          Repo.delete_all(
            from(update in PriceUpdate,
              as: :update,
              where: update.hash in ^hashes,
              where: not exists(incomplete_replay_job)
            )
          )

        count
    end
  end

  @doc false
  def oldest_updates_query(batch_size) do
    newer_observation =
      from(observation in PriceObservation,
        inner_join: update in assoc(observation, :update),
        inner_join: block in Block,
        on: block.hash == update.block_hash and block.consensus == true,
        where: observation.market_id == parent_as(:retained_observation).market_id,
        where: update.status == 1 and observation.accepted == true,
        where:
          observation.block_number > parent_as(:retained_observation).block_number or
            (observation.block_number == parent_as(:retained_observation).block_number and
               update.index > parent_as(:update).index)
      )

    retained_observation =
      from(observation in PriceObservation,
        as: :retained_observation,
        inner_join: block in Block,
        on: block.hash == parent_as(:update).block_hash and block.consensus == true,
        where: observation.update_hash == parent_as(:update).hash,
        where: parent_as(:update).status == 1 and observation.accepted == true,
        where: not exists(newer_observation)
      )

    incomplete_replay_job = incomplete_replay_job_query()

    from(update in PriceUpdate,
      as: :update,
      where: not exists(incomplete_replay_job),
      where: not exists(retained_observation),
      order_by: [asc: update.block_number, asc: update.index],
      limit: ^batch_size,
      select: {update.hash, update.timestamp}
    )
  end

  defp incomplete_replay_job_query do
    from(job in "paxeer_x_price_acceptance_backfill",
      where: job.block_hash == parent_as(:update).block_hash and job.completed == false,
      select: 1
    )
  end

  @doc """
  Whether any block height has been scanned for submissions, by this node or by any
  indexer writing to the same database. A compacted watermark or a stored submission
  also counts as scanned.
  """
  @spec scanned_any?() :: boolean()
  def scanned_any? do
    Repo.exists?(PriceFeedScannedBlock) or
      Repo.exists?(
        from(counter in LastFetchedCounter,
          where: fragment("starts_with(?, ?)", counter.counter_type, "paxeer_x_price_feed_scanned_through_")
        )
      ) or Repo.exists?(PriceUpdate)
  end

  @doc """
  Whether a block within `window_blocks` of the current height has been successfully
  scanned for submissions, by this node or any indexer writing to the same database.
  Compaction retains the highest successful scan in a durable counter in the same
  transaction that removes its marker; failed and unavailable heights do not count.
  """
  @spec scanned_recently?(non_neg_integer()) :: boolean()
  def scanned_recently?(window_blocks) when is_integer(window_blocks) and window_blocks >= 0 do
    PriceGate.read(fn ->
      minimum_block = Chain.block_height(api?: true) - window_blocks

      Repo.replica().exists?(
        from(scanned in PriceFeedScannedBlock,
          where: scanned.status == "scanned" and scanned.block_number >= ^minimum_block
        )
      ) or
        Repo.replica().exists?(
          from(counter in LastFetchedCounter,
            where: counter.counter_type == @last_successful_scan_counter and counter.value >= ^minimum_block
          )
        )
    end)
  end

  @doc """
  The symbol of each known market among `market_ids`, by market id.
  """
  @spec market_symbols([non_neg_integer()]) :: %{non_neg_integer() => String.t()}
  def market_symbols([]), do: %{}

  def market_symbols(market_ids) do
    PriceGate.read(fn ->
      PriceMarket
      |> where([market], market.market_id in ^Enum.uniq(market_ids))
      |> select([market], {market.market_id, market.symbol})
      |> Repo.replica().all()
      |> Map.new()
    end)
  end

  @doc """
  The symbol of each known market the given submissions carry an observation for, by
  market id.
  """
  @spec update_market_symbols([PriceUpdate.t()]) :: %{non_neg_integer() => String.t()}
  def update_market_symbols(updates) do
    updates
    |> Enum.flat_map(fn update -> Enum.map(update.observations, & &1.market_id) end)
    |> market_symbols()
  end

  @doc """
  How many submissions the block with the given hash carries.
  """
  @spec block_update_count(Hash.Full.t()) :: non_neg_integer()
  def block_update_count(block_hash),
    do: PriceGate.read(fn -> Repo.replica().one(block_update_count_query(block_hash)) end)

  @doc false
  def block_update_count_query(block_hash),
    do: from(update in PriceUpdate, where: update.block_hash == ^block_hash, select: count())

  @doc """
  How many submissions each of the blocks with the given hashes carries, by block hash;
  a block without submissions has no entry.
  """
  @spec block_update_counts([Hash.Full.t()]) :: %{Hash.Full.t() => non_neg_integer()}
  def block_update_counts([]), do: %{}

  def block_update_counts(block_hashes) when is_list(block_hashes) do
    PriceGate.read(fn ->
      block_hashes
      |> block_update_counts_query()
      |> Repo.replica().all()
      |> Map.new()
    end)
  end

  @doc false
  def block_update_counts_query(block_hashes) do
    from(update in PriceUpdate,
      where: update.block_hash in ^block_hashes,
      group_by: update.block_hash,
      select: {update.block_hash, count()}
    )
  end

  @doc """
  How many submissions have been stored since the chain was first scanned, deleted by
  retention or not. Before the counter exists it is the number of stored submissions.
  """
  @spec total_update_count() :: non_neg_integer()
  def total_update_count do
    PriceGate.read(fn ->
      case LastFetchedCounter.get(@total_update_counter, nullable: true, api?: true) do
        nil -> retained_count_estimate()
        value -> value |> Decimal.to_integer() |> max(0)
      end
    end)
  end

  # Never scan the archive on a stats request while the durable total is absent.
  defp retained_count_estimate do
    sample = Repo.replica().aggregate(from(u in PriceUpdate, limit: 1001), :count)

    if sample <= 1000,
      do: sample,
      else: max(sample, Helper.estimated_count_from("paxeer_x_price_updates", api?: true) || 0)
  end

  @spec update_count_24h() :: non_neg_integer()
  def update_count_24h do
    PriceGate.read(fn -> @day_counter |> LastFetchedCounter.get(api?: true) |> Decimal.to_integer() end)
  end

  @doc "Refresh the stored day count from a background worker, once across concurrent replicas."
  def refresh_update_count_24h do
    Repo.transaction(
      fn ->
        if Repo.query!("SELECT pg_try_advisory_xact_lock(hashtext($1))", [@day_counter]).rows == [[true]] do
          {:ok, _} = LastFetchedCounter.upsert(%{counter_type: @day_counter, value: count_updates_24h()})
        end
      end,
      timeout: 120_000
    )
  end

  defp count_updates_24h do
    # replace_block_updates copies the block timestamp. Walk the existing
    # timestamp index and probe only those hashes, even on a cold stats cache.
    submissions =
      from(u in PriceUpdate,
        where: u.block_hash == parent_as(:block).hash,
        select: %{hash: u.block_hash},
        offset: 0
      )

    from(b in Block,
      as: :block,
      inner_lateral_join: u in subquery(submissions),
      on: true,
      where: b.consensus and b.timestamp >= ago(24, "hour"),
      select: count()
    )
    |> Repo.one(timeout: 120_000)
  end

  defp cast_hashes(%{hash: hash, feeder_hash: feeder_hash} = update) do
    {:ok, hash} = Hash.Full.cast(hash)
    {:ok, feeder_hash} = Hash.Address.cast(feeder_hash)
    %{update | hash: hash, feeder_hash: feeder_hash}
  end

  defp consensus_updates_query do
    from(update in PriceUpdate,
      as: :update,
      inner_join: block in Block,
      on: block.hash == update.block_hash and block.consensus == true,
      order_by: [desc: update.block_number, desc: update.index]
    )
  end

  defp filter_feeder(query, nil), do: query
  defp filter_feeder(query, feeder), do: where(query, [update], update.feeder_hash == ^feeder)

  defp filter_market(query, nil), do: query

  defp filter_market(query, market_id) do
    where(
      query,
      [update],
      exists(
        from(observation in PriceObservation,
          where: observation.update_hash == parent_as(:update).hash and observation.market_id == ^market_id
        )
      )
    )
  end

  defp page_updates(query, %PagingOptions{key: {block_number, index}}) do
    where(
      query,
      [update: update],
      update.block_number <= ^block_number and
        (update.block_number < ^block_number or update.index < ^index)
    )
  end

  defp page_updates(query, _paging_options), do: query

  defp page_observations(query, %PagingOptions{key: {block_number, index}}) do
    # The range already excludes newer blocks. Repeating it as < inside
    # the OR makes the planner underestimate deep pages and sort the tail.
    where(
      query,
      [observation, update],
      observation.block_number <= ^block_number and
        (observation.block_number != ^block_number or update.index < ^index)
    )
  end

  defp page_observations(query, _paging_options), do: query

  defp page_size(%PagingOptions{page_size: page_size}) when is_integer(page_size) and page_size > 0, do: page_size
  defp page_size(_paging_options), do: @default_page_size

  defp preload_observations(query) do
    preload(query, observations: ^from(observation in PriceObservation, order_by: observation.market_id))
  end
end
