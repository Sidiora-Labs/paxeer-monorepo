defmodule Explorer.Chain.Fetcher.CheckBytecodeMatchingOnDemand do
  @moduledoc """
  Compare indexed runtime code with latest without blocking page requests.
  Verified source stays bound to its original code.
  """

  use GenServer
  import Ecto.Query

  alias Explorer.Chain.{Address, Data, Hash, SmartContract}
  alias Explorer.Chain.Cache.Accounts
  alias Explorer.Chain.Events.Publisher
  alias Explorer.Chain.SmartContract.Proxy.Models.Implementation
  alias Explorer.Repo
  alias Explorer.Utility.AddressContractCodeFetchAttempt, as: Attempt
  alias Explorer.Utility.RateLimiter

  @check_bytecode_interval 86_400
  @confirmation_delay 2_000
  @workers 4
  @capacity @workers + 32

  def trigger_check(caller \\ nil, address, smart_contract)

  def trigger_check(caller, %Address{} = address, contract) do
    if Address.smart_contract_with_nonempty_code?(address) and not Address.eoa_with_code?(address) and
         not recently_checked?(address.hash, contract) do
      enqueue(address.hash, caller)
    else
      :ignore
    end
  end

  def trigger_check(_, _, _), do: :ignore

  # A verified page already carries its last successful check. A borrowed
  # contract's timestamp says nothing about the address being viewed.
  defp recently_checked?(hash, %SmartContract{address_hash: hash, bytecode_checked_at: checked}) do
    recent?(checked, DateTime.add(DateTime.utc_now(), -@check_bytecode_interval, :second))
  end

  defp recently_checked?(_, _), do: false

  # Reserve before casting so even a suspended dispatcher has a bounded mailbox.
  # Keep just the hash and caller, never the page's code or loaded associations.
  defp enqueue(hash, caller) do
    table = :ets.whereis(__MODULE__)

    if table != :undefined and :ets.insert_new(table, {hash}) do
      if :ets.info(table, :size) <= @capacity do
        GenServer.cast(:ets.info(table, :owner), {:check, hash, caller})
      else
        :ets.delete(table, hash)
      end
    end

    :ok
  rescue
    ArgumentError -> :ok
  end

  def start_link(_), do: GenServer.start_link(__MODULE__, [], name: __MODULE__)

  @impl true
  def init(_) do
    :ets.new(__MODULE__, [:named_table, :public, :set])
    {:ok, %{active: %{}, queue: :queue.new()}}
  end

  @impl true
  def handle_cast({:check, hash, caller}, state) do
    {:noreply, dispatch(%{state | queue: :queue.in({hash, caller}, state.queue)})}
  end

  @impl true
  def handle_info({:DOWN, ref, :process, _, _}, state) do
    {hash, active} = Map.pop!(state.active, ref)
    :ets.delete(__MODULE__, hash)
    {:noreply, dispatch(%{state | active: active})}
  end

  defp dispatch(%{active: active} = state) when map_size(active) >= @workers, do: state

  defp dispatch(state) do
    case :queue.out(state.queue) do
      {{:value, {hash, caller}}, queue} ->
        {_, ref} = spawn_monitor(fn -> check(hash, caller) end)
        %{state | active: Map.put(state.active, ref, hash), queue: queue}

      {:empty, _} ->
        state
    end
  end

  @doc """
  Check against the primary, never trusting ownership from a borrowed twin.
  A deferred address has a lease without a successful check and needs revisiting.
  """
  @spec check(Hash.Address.t(), String.t() | nil) :: :changed | :unchanged | :skipped | :deferred | :failed
  def check(hash, caller \\ nil) do
    now = DateTime.utc_now()
    cutoff = DateTime.add(now, -@check_bytecode_interval, :second)

    query =
      from(a in Address,
        left_join: sc in SmartContract,
        on: sc.address_hash == a.hash,
        left_join: t in Attempt,
        on: t.address_hash == a.hash,
        where: a.hash == ^hash and not is_nil(a.contract_code),
        select: %{
          stored: a.contract_code,
          id: sc.id,
          flagged: sc.is_changed_bytecode,
          checked: sc.bytecode_checked_at,
          retries: t.retries_number,
          attempted: t.updated_at
        }
      )

    with %{stored: %Data{} = stored} = record <- Repo.one(query),
         false <- Address.eoa_with_code?(%Address{contract_code: stored}),
         false <- recent?(record.checked, cutoff),
         false <- record.retries in [nil, 0] and recent?(record.attempted, cutoff) do
      claim_and_check(hash, caller, record, now, cutoff)
    else
      _ -> :skipped
    end
  end

  defp recent?(time, cutoff), do: not is_nil(time) and DateTime.compare(time, cutoff) == :gt

  defp claim_and_check(hash, caller, record, now, cutoff) do
    with true <- Attempt.claim_check(hash, now, cutoff),
         :allow <- RateLimiter.check_rate(caller, :on_demand),
         {:ok, code} <- fetch_code(hash),
         :ok <- confirm(hash, record, code),
         {:ok, result} <- Repo.transaction(fn -> persist(hash, record, code, now) end) do
      notify(result, hash, code)
    else
      false ->
        :deferred

      :deny ->
        Attempt.release_check(hash, now)
        :skipped

      _ ->
        Attempt.fail_check(hash, now, DateTime.utc_now())
        :failed
    end
  end

  defp confirm(hash, record, code) do
    mismatch = code != record.stored

    if mismatch != (record.flagged || false) do
      Process.sleep(@confirmation_delay)
      if fetch_code(hash) == {:ok, code}, do: :ok, else: :error
    else
      :ok
    end
  end

  defp fetch_code(hash) do
    rpc = Application.fetch_env!(:explorer, :json_rpc_named_arguments)
    floor = Explorer.Chain.block_height()

    # Keep the height and code on the same endpoint and round trip. Two
    # identical reads alone cannot distinguish a lagging node from a change.
    requests = [
      EthereumJSONRPC.request(%{id: 0, method: "eth_getCode", params: [to_string(hash), "latest"]}),
      EthereumJSONRPC.request(%{id: 1, method: "eth_blockNumber", params: []})
    ]

    with {:ok, [%{id: _, result: _}, %{id: _, result: _}] = responses} <- EthereumJSONRPC.json_rpc(requests, rpc),
         %{0 => hex, 1 => "0x" <> height} <- Map.new(responses, &{&1.id, &1.result}),
         true <- Regex.match?(~r/\A[0-9a-fA-F]+\z/, height),
         {number, ""} when number >= floor <- Integer.parse(height, 16),
         {:ok, %Data{bytes: bytes} = code} when byte_size(bytes) > 3 <- Data.cast(hex) do
      {:ok, code}
    else
      _ -> :error
    end
  rescue
    ArgumentError -> :error
  catch
    :exit, _ -> :error
  end

  defp persist(hash, record, code, claimed_at) do
    now = DateTime.utc_now()
    # Verification locks the address before inserting the source. Check again
    # under that lock, without holding a connection during either read.
    address = Address.address_query(hash)
    current = address |> lock("FOR UPDATE") |> select([a], a.contract_code) |> Repo.one()
    if current != record.stored, do: Repo.rollback(:stale)

    result = save(hash, record, code, now)
    unless Attempt.complete_check(hash, claimed_at, now), do: Repo.rollback(:expired)
    result
  end

  defp save(hash, %{id: nil, stored: stored}, code, now) do
    if Repo.exists?(from(sc in SmartContract, where: sc.address_hash == ^hash)), do: Repo.rollback(:verified)

    if code == stored do
      :unchanged
    else
      {1, _} = Repo.update_all(Address.address_query(hash), set: [contract_code: code, updated_at: now])
      Implementation.delete_implementations([hash])
      :replaced
    end
  end

  defp save(hash, record, code, now) do
    changed = code != record.stored
    query = from(sc in SmartContract, where: sc.address_hash == ^hash and sc.id == ^record.id)
    fields = [is_changed_bytecode: changed, bytecode_checked_at: now, updated_at: now]
    if Repo.update_all(query, set: fields) != {1, nil}, do: Repo.rollback(:stale)
    if changed == record.flagged, do: :unchanged, else: :flag_changed
  end

  defp notify(:unchanged, _, _), do: :unchanged

  defp notify(:replaced, hash, code) do
    Accounts.invalidate(hash)
    Publisher.broadcast(%{fetched_bytecode: [hash, Data.to_string(code)]}, :on_demand)
    :changed
  end

  defp notify(:flag_changed, hash, _) do
    Accounts.invalidate(hash)
    Publisher.broadcast(%{changed_bytecode: [hash]}, :on_demand)
    :changed
  end
end
