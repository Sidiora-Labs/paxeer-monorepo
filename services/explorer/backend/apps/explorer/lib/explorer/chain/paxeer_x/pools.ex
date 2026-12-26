defmodule Explorer.Chain.PaxeerX.Pools do
  import Ecto.Query
  alias Explorer.{PagingOptions, Repo}
  alias Explorer.Chain.{Block, Hash}
  alias Explorer.Chain.PaxeerX.{Pool, PoolEvent, PriceRound}

  def manager do
    config = Application.get_env(:indexer, Indexer.Fetcher.PaxeerX.PoolEvents, [])

    case Hash.Address.cast(config[:manager]) do
      {:ok, hash} -> hash
      _ -> nil
    end
  end

  def list_pools(%PagingOptions{} = paging) do
    case manager() do
      nil ->
        []

      manager ->
        query =
          from(p in Pool,
            join: b in Block,
            on: b.hash == p.block_hash and b.consensus,
            where: p.manager == ^manager,
            order_by: [asc: p.id]
          )

        query =
          case paging.key do
            {id} -> where(query, [p], p.id > ^id)
            _ -> query
          end

        query |> limit(^size(paging)) |> Repo.replica().all() |> Enum.map(&detail/1)
    end
  end

  def get_pool(id) do
    with {:ok, id} <- Hash.Full.cast(id), %Hash{} = manager <- manager() do
      from(p in Pool,
        join: b in Block,
        on: b.hash == p.block_hash and b.consensus,
        where: p.id == ^id and p.manager == ^manager
      )
      |> Repo.replica().one()
      |> case do
        nil -> nil
        pool -> detail(pool)
      end
    else
      _ -> nil
    end
  end

  def list_events(id, kind, %PagingOptions{} = paging) do
    names =
      case kind do
        :swaps -> ["Swap", "OracleSwap"]
        :liquidity -> ["ModifyLiquidity", "OracleLiquidity"]
      end

    with {:ok, id} <- Hash.Full.cast(id), %Hash{} = manager <- manager() do
      events_query(id, manager)
      |> where([e], e.event_name in ^names)
      |> page_events(paging)
      |> Repo.replica().all()
    else
      _ -> []
    end
  end

  def list_rounds(market_id, %PagingOptions{} = paging) do
    from(r in PriceRound,
      join: b in Block,
      on: b.hash == r.block_hash and b.consensus,
      where: r.market_id == ^market_id
    )
    |> page_events(paging)
    |> Repo.replica().all()
  end

  defp events_query(id, manager) do
    from(e in PoolEvent,
      join: b in Block,
      on: b.hash == e.block_hash and b.consensus,
      where: e.pool_id == ^id and e.manager == ^manager
    )
  end

  defp page_events(query, paging) do
    query =
      case paging.key do
        {number, index, hash} ->
          where(
            query,
            [e],
            e.block_number < ^number or
              (e.block_number == ^number and e.log_index < ^index) or
              (e.block_number == ^number and e.log_index == ^index and e.transaction_hash < ^hash)
          )

        _ ->
          query
      end

    query |> order_by([e], desc: e.block_number, desc: e.log_index, desc: e.transaction_hash) |> limit(^size(paging))
  end

  defp size(%PagingOptions{page_size: size}) when is_integer(size) and size > 0, do: min(size, 101)
  defp size(_), do: 51

  defp detail(pool) do
    state =
      events_query(pool.id, pool.manager)
      |> order_by([e], asc: e.block_number, asc: e.log_index, asc: e.transaction_hash)
      |> Repo.replica().all()
      |> Enum.reduce(pool.parameters, fn event, state ->
        state =
          Map.merge(
            state,
            Map.drop(event.parameters, [
              "id",
              "sender",
              "owner",
              "amount0",
              "amount1",
              "shares",
              "salt",
              "liquidityDelta",
              "tickLower",
              "tickUpper"
            ])
          )

        case event.event_name do
          "OracleModeChanged" -> Map.put(state, "mode", event.parameters["modeAfter"])
          "ModifyLiquidity" -> update_liquidity(state, event.parameters)
          "Initialize" -> Map.put_new(state, "liquidity", "0")
          _ -> state
        end
      end)

    %{pool | parameters: state}
  end

  defp update_liquidity(state, %{"tickLower" => lower, "tickUpper" => upper, "liquidityDelta" => delta}) do
    tick = String.to_integer(state["tick"])

    if tick >= String.to_integer(lower) and tick < String.to_integer(upper) do
      Map.put(
        state,
        "liquidity",
        Integer.to_string(String.to_integer(state["liquidity"] || "0") + String.to_integer(delta))
      )
    else
      state
    end
  end

  defp update_liquidity(state, _), do: state

  def replace_block(%Block{} = block, rows, manager) do
    {:ok, manager} = Hash.Address.cast(manager)

    Repo.transaction(fn ->
      Repo.query!("SELECT pg_advisory_xact_lock($1)", [block.number])

      if not Repo.exists?(from(b in Block, where: b.hash == ^block.hash and b.consensus)) do
        Repo.rollback(:non_consensus)
      end

      Repo.delete_all(from(p in Pool, where: p.block_hash == ^block.hash and p.manager == ^manager))
      Repo.delete_all(from(e in PoolEvent, where: e.block_hash == ^block.hash and e.manager == ^manager))
      Repo.delete_all(from(r in PriceRound, where: r.block_hash == ^block.hash))
      events = Enum.map(rows.pool_events, &cast_row(&1, block))
      rounds = Enum.map(rows.price_rounds, &cast_row(&1, block))
      Repo.insert_all(PoolEvent, events)
      Repo.insert_all(PriceRound, rounds)

      pools =
        for e <- events, e.event_name in ["Initialize", "OraclePoolInitialized"] do
          %{
            id: e.pool_id,
            block_hash: block.hash,
            block_number: block.number,
            log_index: e.log_index,
            manager: manager,
            class: if(e.event_name == "Initialize", do: "cl", else: "oracle"),
            parameters: e.parameters
          }
        end

      Repo.insert_all(Pool, pools)

      Repo.insert_all("paxeer_x_pool_scanned_blocks", [%{block_hash: block.hash.bytes, manager: manager.bytes}],
        on_conflict: :nothing
      )

      %{pools: length(pools), pool_events: length(events), price_rounds: length(rounds)}
    end)
  end

  defp cast_row(row, block) do
    row = Map.merge(row, %{block_hash: block.hash, block_number: block.number})

    Enum.reduce([:transaction_hash, :pool_id, :manager], row, fn key, acc ->
      case Map.fetch(acc, key) do
        {:ok, value} ->
          type = if key == :manager, do: Hash.Address, else: Hash.Full
          {:ok, hash} = type.cast(value)
          Map.put(acc, key, hash)

        :error ->
          acc
      end
    end)
  end

  def unscanned_blocks(start_block, manager, limit \\ 100) do
    {:ok, manager} = Hash.Address.cast(manager)

    from(b in Block,
      left_join: s in "paxeer_x_pool_scanned_blocks",
      on: s.block_hash == b.hash and s.manager == ^manager.bytes,
      where: b.consensus and b.number >= ^start_block and is_nil(s.block_hash),
      order_by: [asc: b.number],
      limit: ^limit,
      select: b
    )
    |> Repo.all()
  end
end
