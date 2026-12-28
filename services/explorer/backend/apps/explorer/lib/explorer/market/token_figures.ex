defmodule Explorer.Market.TokenFigures do
  @moduledoc """
  API-local market snapshots. Only range misses enter the server. Source work
  runs in supervised tasks, with a single rolling budget for every pool call.
  """
  use GenServer
  require Logger

  alias Explorer.Market.Fetcher.Coin
  alias Explorer.Market.TokenFigures.{Budget, Catalog, History, Launchpad, Trades, Values}

  @empty Map.new(
           ~w(price_usd price_1h_ago_usd price_1h_ago_at observed_at source_observed_at hours_24h
    change_1h change_24h change_7d market_cap_usd fdv_usd volume_24h_usd
    liquidity_usd circulating_supply trades_24h high_24h_usd low_24h_usd price_source updated_at about links)a,
           &{&1, nil}
         )

  def start_link(opts) do
    GenServer.start_link(__MODULE__, Keyword.merge(Application.get_env(:explorer, __MODULE__, []), opts),
      name: __MODULE__
    )
  end

  def read(key) do
    if key == :list or match?({:overview, _}, key) do
      case :ets.lookup(__MODULE__, :quote_expiry) do
        [{_, deadline, clock}] when is_integer(deadline) ->
          if clock.() >= deadline, do: GenServer.call(__MODULE__, :expire_quotes)

        _ ->
          :ok
      end
    end

    case :ets.lookup(__MODULE__, key) do
      [{_, value}] -> {:ok, value}
      [] -> {:error, :not_found}
    end
  rescue
    ArgumentError -> :busy
  end

  @impl true
  def init(opts) do
    :ets.new(__MODULE__, [:named_table, :protected, read_concurrency: true])

    state = %{
      opts: opts,
      clock: opts[:clock] || fn -> System.system_time(:second) end,
      catalog: %{"native" => Catalog.native()},
      feeds: Catalog.feeds(),
      wrappers: Catalog.wrappers(),
      pools: %{},
      quotes: %{},
      details: %{},
      holders: %{},
      accounts: [],
      times: %{},
      tasks: %{},
      queue: [],
      waiting: %{},
      ranges: %{},
      outages: %{},
      budget: %Budget{}
    }

    send(self(), :catalog)
    send(self(), :quotes)
    send(self(), :poll)
    send(self(), :history)
    send(self(), :detail)
    {:ok, publish(state)}
  end

  @impl true
  def handle_call(:expire_quotes, _, state) do
    quotes = fresh_quotes(state.quotes, state.clock.())
    {:reply, :ok, if(quotes == state.quotes, do: state, else: publish(%{state | quotes: quotes}))}
  end

  def handle_call({:permit, source, class}, _from, state) do
    {result, budget} = Budget.take(state.budget, source, class, System.monotonic_time(:millisecond))
    {:reply, result, %{state | budget: budget}}
  end

  def handle_call({:pause, seconds}, _from, state) do
    budget = Budget.pause(state.budget, seconds, System.monotonic_time(:millisecond))
    {:reply, :busy, outage(%{state | budget: budget}, :pools)}
  end

  def handle_call({:range, key, fetch}, from, state) do
    now = state.clock.()

    case state.ranges[key] do
      {t, result} when now - t < 60 ->
        {:reply, result, state}

      _ ->
        cond do
          Map.has_key?(state.waiting, key) ->
            {:noreply, update_in(state.waiting[key], &[from | &1])}

          map_size(state.waiting) >= 16 ->
            {:reply, :busy, state}

          true ->
            state = start(state, {:range, key}, fetch)
            {:noreply, put_in(state.waiting[key], [from])}
        end
    end
  end

  @impl true
  def handle_info({:timeout, task}, state) do
    if Map.has_key?(state.tasks, task.ref), do: Task.shutdown(task, :brutal_kill)
    {:noreply, finish(state, task.ref, :error)}
  end

  def handle_info(:catalog, state) do
    Process.send_after(self(), :catalog, 60_000)
    state = state |> refresh_times() |> start(:accounts, &Catalog.accounts/0)
    {:noreply, start(state, :catalog, &Catalog.load/0)}
  end

  def handle_info(:quotes, state) do
    Process.send_after(self(), :quotes, 5_000)
    now = state.clock.()

    quotes =
      Enum.reduce(state.feeds, state.quotes, fn {address, feed}, acc ->
        received = Catalog.received(feed)
        coin = Catalog.quote(feed)
        time = Values.unix(coin.last_updated) || received

        if Values.string(coin.fiat_value) && time && Coin.fresh?({received, time}, now) &&
             received == Catalog.received(feed) do
          Map.put(acc, address, {coin, time, received})
        else
          acc
        end
      end)
      |> fresh_quotes(now)

    if quotes == state.quotes, do: {:noreply, state}, else: {:noreply, publish(%{state | quotes: quotes})}
  end

  def handle_info(:poll, state) do
    Process.send_after(self(), :poll, 30_000)
    now = state.clock.()
    pools = Map.filter(state.pools, fn {_, pool} -> now - pool.seen < 900 end)

    details =
      Map.filter(state.details, fn {{_, address}, _} ->
        Map.has_key?(pools, address) or Map.has_key?(state.feeds, address)
      end)

    state = publish(%{state | pools: pools, details: details})

    case state.opts[:api_url] do
      url when is_binary(url) and url != "" -> {:noreply, start(state, :pools, fn -> Launchpad.refresh(url) end)}
      _ -> {:noreply, state}
    end
  end

  def handle_info(:history, state) do
    Process.send_after(self(), :history, 60_000)
    now = state.clock.()

    next =
      for {address, feed} <- state.feeds,
          {kind, resolution, from} <- [
            {:hours, "60", History.step(now, 3600) - 199 * 3600},
            {:minutes, "1", History.step(now, 60) - 999 * 60},
            {:days, "1D", 0}
          ],
          reduce: state do
        acc ->
          start(acc, {kind, address}, fn ->
            with {:ok, rows} when rows != [] <- History.chainflow(feed, resolution, from, now) do
              {:ok, %{from: from, rows: rows, position: nil}}
            else
              _ -> :error
            end
          end)
      end

    {:noreply, next}
  end

  def handle_info(:detail, state) do
    Process.send_after(self(), :detail, 2800)
    {:noreply, next_detail(state)}
  end

  def handle_info({ref, result}, state) when is_reference(ref) do
    Process.demonitor(ref, [:flush])
    {:noreply, finish(state, ref, result)}
  end

  def handle_info({:DOWN, ref, _, _, _}, state), do: {:noreply, finish(state, ref, :error)}

  defp next_detail(%{queue: []} = state), do: state

  defp next_detail(%{queue: [{kind, address} = key | rest]} = state) do
    pool = state.pools[address]
    state = %{state | queue: rest}
    url = state.opts[:api_url]
    metadata = state.opts[:metadata_url]
    now = state.clock.()

    cond do
      is_nil(pool) -> next_detail(state)
      not due?(kind, state.details[key], pool, now, state.opts) -> next_detail(state)
      kind == :metadata -> start(state, key, fn -> Launchpad.metadata(metadata, address) end)
      kind == :trades -> start(state, key, fn -> Trades.load(url, pool) end)
      kind in [:hours, :days] -> start(state, key, fn -> History.pool_history(url, pool, now, kind) end)
    end
  end

  defp enqueue(state) do
    now = state.clock.()

    pending =
      for {address, pool} <-
            Enum.sort_by(state.pools, fn {_, pool} -> pool.stats["txCount24h"] |> Values.integer() || 0 end, :desc),
          kind <- [:hours, :trades, :days, :metadata],
          not Map.has_key?(state.feeds, address),
          key = {kind, address},
          key not in Map.values(state.tasks),
          due?(kind, state.details[key], pool, now, state.opts),
          do: key

    %{state | queue: Enum.uniq(state.queue ++ pending)}
  end

  defp due?(:metadata, data, _, now, opts) do
    opts[:metadata_url] not in [nil, ""] and (is_nil(data) or now - data.seen >= 1800)
  end

  defp due?(_, data, pool, _, _), do: pool.usd && (is_nil(data) or data.position != pool.position)

  defp start(state, key, fun) do
    if key in Map.values(state.tasks) do
      state
    else
      task =
        Task.Supervisor.async_nolink(Explorer.MarketTaskSupervisor, fn ->
          try do
            fun.()
          rescue
            _ -> :error
          catch
            :exit, _ -> :error
          end
        end)

      timeout = if match?({:range, _}, key), do: 2800, else: 25_000
      Process.send_after(self(), {:timeout, task}, timeout)
      %{state | tasks: Map.put(state.tasks, task.ref, key)}
    end
  end

  defp finish(state, ref, result) do
    {key, tasks} = Map.pop(state.tasks, ref)
    state = %{state | tasks: tasks}

    case key do
      {:range, range} -> complete(state, range, result)
      nil -> state
      _ -> update_snapshot(state, key, result)
    end
  end

  defp complete(state, key, result) do
    now = state.clock.()

    {result, ranges} =
      case result do
        {:ok, _} ->
          ranges = state.ranges |> Map.filter(fn {_, {t, _}} -> now - t < 900 end) |> Map.put(key, {now, result})

          if map_size(ranges) > 64 do
            {oldest, _} = Enum.min_by(ranges, fn {_, {t, _}} -> t end)
            {result, Map.delete(ranges, oldest)}
          else
            {result, ranges}
          end

        :busy ->
          {:busy, state.ranges}

        _ ->
          case state.ranges[key] do
            {t, old} when now - t < 900 -> {old, state.ranges}
            _ -> {:busy, state.ranges}
          end
      end

    Enum.each(state.waiting[key], &GenServer.reply(&1, result))
    %{state | waiting: Map.delete(state.waiting, key), ranges: ranges}
  end

  defp source(:pools), do: :launchpad
  defp source({:metadata, _}), do: :metadata
  defp source({_, address}), do: if(Map.has_key?(Catalog.feeds(), address), do: :chainflow, else: :launchpad)
  defp source(_), do: :explorer

  defp outage(state, key) do
    provider = source(key)
    unless Map.has_key?(state.outages, provider), do: Logger.warning("Market refresh unavailable: #{provider}")
    %{state | outages: Map.put_new(state.outages, provider, key)}
  end

  defp update_snapshot(state, key, result) do
    case result do
      {:ok, value} ->
        # A different coin or resolution can stay healthy throughout the outage.
        outages = Map.reject(state.outages, fn {_, failed} -> failed == key end)
        %{state | outages: outages} |> save(key, value) |> publish()

      :busy ->
        state

      _ ->
        outage(state, key)
    end
  end

  defp save(state, :accounts, accounts), do: %{state | accounts: accounts}

  defp save(state, :catalog, {catalog, holders}) do
    for address <- Map.keys(state.catalog) -- Map.keys(catalog) do
      :ets.delete(__MODULE__, {:overview, address})
      :ets.delete(__MODULE__, {:history, address})
      :ets.delete(__MODULE__, {:trades, address})
      :ets.delete(__MODULE__, {:holders, address})
    end

    %{state | catalog: catalog, holders: holders}
  end

  defp save(state, :pools, pools) do
    now = state.clock.()
    fresh = Map.new(pools, fn {address, pool} -> {address, Map.put(pool, :seen, now)} end)

    budget =
      if state.budget.pause && System.monotonic_time(:millisecond) >= state.budget.pause,
        do: %{state.budget | delay: 0, pause: nil},
        else: state.budget

    enqueue(%{state | pools: Map.merge(state.pools, fresh), budget: budget})
  end

  defp save(state, :times, times) do
    active = for {{:trades, _}, data} <- state.details, row <- data.rows, do: row.key
    %{state | times: Map.take(Map.merge(state.times, times), active)}
  end

  defp save(state, {:trades, _} = key, value) do
    previous = state.details[key]
    rows = (value.rows ++ if(previous, do: previous.rows, else: [])) |> Enum.uniq_by(& &1.order) |> Enum.take(100)
    state = put_in(state.details[key], Map.merge(value, %{rows: rows, seen: state.clock.()}))
    start(state, :times, fn -> Trades.block_times(value.rows) end)
  end

  defp save(state, key, value) do
    put_in(state.details[key], Map.put(value, :seen, state.clock.()))
  end

  defp refresh_times(state) do
    rows = for {{:trades, _}, data} <- state.details, row <- data.rows, not Map.has_key?(state.times, row.key), do: row
    if rows == [], do: state, else: start(state, :times, fn -> Trades.block_times(rows) end)
  end

  # A successful stats poll with the same last trade also confirms the cached series.
  defp detail(state, pool, kind, address, now) do
    data = state.details[{kind, address}]
    if data && ((pool && pool.position == data.position) || now - data.seen <= 900), do: data
  end

  defp fresh_quotes(quotes, now) do
    Map.filter(quotes, fn {_, {_, time, received}} ->
      Coin.fresh?({received, time}, now)
    end)
  end

  defp publish(state) do
    now = state.clock.()
    state = %{state | quotes: fresh_quotes(state.quotes, now)}

    entries =
      Enum.map(state.catalog, fn {address, token} ->
        pool = state.pools[address]
        row = Map.merge(@empty, token)
        row = if pool && pool.created, do: %{row | created_at: pool.created}, else: row
        hours = detail(state, pool, :hours, address, now)
        days = detail(state, pool, :days, address, now)
        minutes = detail(state, nil, :minutes, address, now)
        start = if pool && pool.created, do: History.step(pool.created, 86400), else: 0
        source = state.feeds[address] || if(pool && pool.usd, do: :launchpad)

        first = if days && days.rows != [], do: hd(days.rows).t

        :ets.insert(
          __MODULE__,
          {{:history, address},
           %{
             clock: state.clock,
             source: source,
             id: pool && pool.id,
             first: first,
             base: state.opts[:api_url],
             start: start,
             days: days,
             hours: hours,
             minutes: minutes
           }}
        )

        trades = detail(state, pool, :trades, address, now)
        swaps = if trades && source == :launchpad, do: Trades.render(trades.rows, state.times, token.decimals), else: []
        :ets.insert(__MODULE__, {{:trades, address}, swaps})
        metadata = state.details[{:metadata, address}]

        {row, spark} =
          cond do
            state.feeds[address] ->
              quote = state.quotes[address]

              figures =
                if quote do
                  Catalog.figures(token, quote)
                else
                  Catalog.supply(token, Catalog.quote(state.feeds[address]))
                end

              row = Map.merge(row, figures)
              {row, spark} = summarize(row, hours, now, :chainflow)
              {Map.merge(row, History.minute_figures(minutes, row.price_usd, now)), spark}

            pool && pool.usd ->
              figures = Launchpad.figures(pool, token)
              {row, spark} = summarize(Map.merge(row, figures), hours, pool.observed || row.updated_at, :launchpad)
              {row, spark} = History.older_closes(row, spark, days, pool.observed)
              {if(pool.observed, do: row, else: %{row | change_7d: nil, high_24h_usd: nil, low_24h_usd: nil}), spark}

            is_nil(pool) && MapSet.member?(state.wrappers, address) ->
              case state.quotes["native"] do
                nil -> {%{row | stored_price_usd: nil}, []}
                quote -> {Catalog.wrapper_figures(row, quote), []}
              end

            true ->
              {row, []}
          end

        row = if metadata, do: Map.merge(row, Map.take(metadata, [:about, :links])), else: row
        holders = if address == "native", do: state.accounts, else: Map.get(state.holders, address, [])
        :ets.insert(__MODULE__, {{:holders, address}, Catalog.shares(holders, row.total_supply)})
        item = row |> Map.drop([:about, :links]) |> Map.put(:spark, spark)
        {{:overview, address}, Jason.encode!(row), item}
      end)

    items =
      entries
      |> Enum.sort_by(fn {_, _, row} -> {row.address != "native", row.address} end)
      |> Enum.take(500)
      |> Enum.map(&elem(&1, 2))

    updated = items |> Enum.map(& &1.updated_at) |> Enum.reject(&is_nil/1) |> Enum.max(fn -> nil end)
    list = Jason.encode!(%{updated_at: updated, items: items})

    deadline =
      state.quotes
      |> Enum.map(fn {_, {_, time, received}} -> Coin.expires_at({received, time}) end)
      |> Enum.min(fn -> nil end)

    bodies = Enum.map(entries, fn {key, body, _} -> {key, body} end)
    :ets.insert(__MODULE__, [{:quote_expiry, deadline, state.clock}, {:list, list} | bodies])
    state
  end

  defp summarize(row, %{rows: rows, seen: seen}, now, source) when source == :launchpad or now - seen <= 900 do
    {spark, summary} = Map.pop(History.summary(rows, row.price_usd, row.created_at, now, source), :spark)
    {Map.merge(row, summary), spark}
  end

  defp summarize(row, _, _, _), do: {row, []}
end
