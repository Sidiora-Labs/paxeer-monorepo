defmodule Explorer.SmartContract.SiblingVerification do
  @moduledoc """
  Fills the runtime catalog once, then processes imports and publications.
  Each address has its own retry timer. The worker sleeps when the sweep drains.
  """

  use GenServer

  require Logger

  alias Explorer.Chain.{Address, Data, SmartContract}
  alias Explorer.Chain.Events.Subscriber
  alias Explorer.Repo
  alias Explorer.SmartContract.{Helper, RustVerifierInterface, RustVerifierInterfaceBehaviour}
  alias Explorer.SmartContract.SiblingVerification.{Catalog, Key, Source}

  def start_link(_) do
    if enabled?(), do: GenServer.start_link(__MODULE__, [], name: __MODULE__), else: :ignore
  end

  defp enabled? do
    config = Application.get_env(:explorer, RustVerifierInterfaceBehaviour, [])
    settings()[:enabled] && config[:enabled] && config[:type] == "sc_verifier" && RustVerifierInterface.base_url()
  end

  defp settings, do: Application.get_env(:explorer, __MODULE__, [])

  # Called after import commits, including imports without a realtime broadcast.
  def imported(%{addresses: addresses}) when is_list(addresses) do
    if Process.whereis(__MODULE__) do
      for %Address{hash: hash, contract_code: %Data{bytes: code}} <- addresses, byte_size(code) >= 32 do
        enqueue(hash)
      end
    end

    :ok
  end

  def imported(_), do: :ok

  def enqueue(hash) do
    if Process.whereis(__MODULE__) != self(), do: GenServer.cast(__MODULE__, {:refresh, hash})
  end

  @impl true
  def init(_) do
    Subscriber.to(:smart_contract_was_verified, :on_demand)
    Subscriber.to(:contract_verification_result, :on_demand)
    send(self(), :index)
    {:ok, %{queue: :queue.new(), pending: MapSet.new()}}
  end

  @impl true
  def handle_cast({:refresh, hash}, state), do: handle_info({:work, {:refresh, hash}, retry_interval()}, state)

  defp retry_interval, do: min(settings()[:retry_interval], :timer.minutes(5))

  @impl true
  def handle_info(:index, state), do: handle_info({:work, :index, retry_interval()}, state)

  def handle_info({:work, message, delay}, state) do
    {:noreply, work(message, state)}
  rescue
    error ->
      Logger.warning("Sibling catalog operation deferred: #{inspect(error.__struct__)}")
      Process.send_after(self(), {:work, message, backoff(delay)}, delay)
      {:noreply, state}
  end

  def handle_info(:prove, state) do
    {{:value, {key, delay}}, rest} = :queue.out(state.queue)

    case verify(key) do
      :busy ->
        # Contention applies to the entire queue. Keep its head and arm one timer.
        Process.send_after(self(), :prove, :timer.seconds(5))
        {:noreply, state}

      :retry ->
        Process.send_after(self(), {:retry, key, backoff(delay)}, delay)
        advance(state, rest)

      :done ->
        advance(%{state | pending: MapSet.delete(state.pending, key.address_hash)}, rest)
    end
  end

  def handle_info({:retry, key, delay}, state), do: {:noreply, push(state, key, delay)}

  # In split deployments the API publisher runs in a different process tree.
  def handle_info({:chain_event, :contract_verification_result, _, {hash, {:ok, _}}}, state),
    do: handle_cast({:refresh, hash}, state)

  def handle_info({:chain_event, :contract_verification_result, _, {hash, {:ok, _}, _}}, state),
    do: handle_cast({:refresh, hash}, state)

  def handle_info({:chain_event, :smart_contract_was_verified, _, [hash]}, state),
    do: handle_cast({:refresh, hash}, state)

  def handle_info({:chain_event, _, _, _}, state), do: {:noreply, state}

  defp advance(state, queue) do
    unless :queue.is_empty(queue), do: send(self(), :prove)
    {:noreply, %{state | queue: queue}}
  end

  defp backoff(delay), do: min(delay * 2, :timer.minutes(5))

  defp work({:refresh, hash}, state) do
    case Catalog.refresh_hash(hash) do
      nil ->
        state

      %{source_id: nil} = key ->
        schedule(state, key)

      key ->
        sweep(key, nil, 0)
        state
    end
  end

  defp work(:index, state) do
    case Catalog.refresh_page(settings()[:page_size]) do
      :complete -> sweep(nil, nil, 0)
      :more -> Process.send_after(self(), :index, settings()[:sweep_pause])
    end

    state
  end

  defp work({:sweep, bucket, cursor}, state) do
    size = settings()[:page_size]
    page = Catalog.targets(bucket, cursor, size)
    if length(page) == size, do: sweep(bucket, List.last(page).address_hash, settings()[:sweep_pause])
    Enum.reduce(page, state, &schedule(&2, &1))
  end

  defp sweep(bucket, cursor, pause) do
    Process.send_after(self(), {:work, {:sweep, bucket, cursor}, retry_interval()}, pause)
  end

  defp schedule(state, key) do
    if MapSet.member?(state.pending, key.address_hash) do
      state
    else
      push(%{state | pending: MapSet.put(state.pending, key.address_hash)}, key, retry_interval())
    end
  end

  defp push(state, key, delay) do
    if :queue.is_empty(state.queue), do: send(self(), :prove)
    %{state | queue: :queue.in({key, delay}, state.queue)}
  end

  defp verify(key) do
    with [_ | _] = candidates <- Catalog.candidates(key),
         %Address{contract_code: %Data{} = code, verified: verified} = target when verified != true <-
           Repo.get(Address, key.address_hash),
         %{metadata_key: metadata, code_length: length} when metadata == key.metadata_key and length == key.code_length <-
           Key.for_code(code.bytes),
         false <- Repo.exists?(SmartContract.get_by_address_hash_query(target.hash)) do
      data = Helper.fetch_data_for_verification(target.hash, Data.to_string(code))
      try_sources(target, candidates, data)
    else
      _ -> :done
    end
  rescue
    error ->
      Logger.warning("Sibling verification for #{key.address_hash} deferred: #{inspect(error.__struct__)}")
      :retry
  end

  defp try_sources(_, [], _), do: :done

  defp try_sources(target, [{hash, id} | rest], data) do
    source =
      hash
      |> SmartContract.get_by_address_hash_query()
      |> Repo.one()
      |> Repo.preload(:smart_contract_additional_sources)

    if source && source.is_changed_bytecode != true && Source.id(source) == id do
      # The deadline covers one request, even when several sources share a bucket.
      case Catalog.with_compiler_slot(fn -> Source.prove(target, source, data) end) do
        :busy ->
          :busy

        result when result in [:mismatch, {:error, :publish_failed}] ->
          Catalog.remember(target.hash, id)
          try_sources(target, rest, data)

        {:ok, %SmartContract{}} ->
          Catalog.refresh_hash(target.hash)
          :done

        {:ok, nil} ->
          :done

        _ ->
          :retry
      end
    else
      try_sources(target, rest, data)
    end
  end
end
