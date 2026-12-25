defmodule Indexer.Fetcher.OnDemand.ContractCreator do
  @moduledoc """
  Ensures that we have a smart-contract creator address indexed.
  """

  require Logger

  use GenServer
  use Indexer.Fetcher, restart: :permanent

  import EthereumJSONRPC, only: [id_to_params: 1, integer_to_quantity: 1, json_rpc: 2]

  alias EthereumJSONRPC.Nonce
  alias Explorer.Chain.{Address, Block}
  alias Explorer.Chain.Cache.BlockNumber
  alias Explorer.Utility.MissingBlockRange

  import Indexer.Block.Fetcher,
    only: [
      async_import_internal_transactions: 2
    ]

  @table_name :contract_creator_lookup
  @pending_blocks_cache_key "pending_blocks"
  @retry_after_ms :timer.minutes(5)
  @max_search_steps 64

  def start_link(_) do
    GenServer.start_link(__MODULE__, [], name: __MODULE__)
  end

  @spec trigger_fetch(Address.t()) :: :ok | :ignore
  def trigger_fetch(address) do
    # we expect here, that address has 'contract_creation_internal_transaction' and 'contract_creation_transaction' preloads
    creation_transaction = Address.creation_transaction(address)
    creator_hash = creation_transaction && creation_transaction.from_address_hash

    with false <- is_nil(address.contract_code),
         true <- is_nil(creator_hash),
         false <- Address.eoa_with_code?(address),
         true <- begin_lookup(address.hash) do
      GenServer.cast(__MODULE__, {:fetch, address})
    else
      _ ->
        :ignore
    end
  end

  @spec fetch_contract_creator_address_hash(Explorer.Chain.Hash.Address.t()) :: :ok
  defp fetch_contract_creator_address_hash(address_hash) do
    max_block_number = BlockNumber.get_max()

    initial_block_ranges = %{
      left: 0,
      right: max_block_number,
      readable_floor: nil,
      zero_blocks: MapSet.new()
    }

    contract_creation_block_number = find_contract_creation_block_number(initial_block_ranges, address_hash)

    if contract_creation_block_number == :not_known do
      :ets.insert(@table_name, {address_cache_name(address_hash), {:retry_after, retry_after()}})
      Logger.warning("contract creator block is not known from the available node history")
      :ok
    else
      store_pending_creation_block(address_hash, contract_creation_block_number)
    end
  end

  defp store_pending_creation_block(address_hash, contract_creation_block_number) do
    pending_blocks =
      case pending_blocks_cache() do
        [] ->
          []

        [{_, pending_blocks}] ->
          pending_blocks
      end

    updated_pending_blocks =
      case Enum.any?(pending_blocks, fn pending ->
             pending.block_number == contract_creation_block_number and
               pending.address_hash_string == to_string(address_hash)
           end) do
        true ->
          pending_blocks

        false ->
          [
            %{block_number: contract_creation_block_number, address_hash_string: to_string(address_hash)}
            | pending_blocks
          ]
      end

    :ets.insert(@table_name, {@pending_blocks_cache_key, updated_pending_blocks})
    :ets.insert(@table_name, {address_cache_name(address_hash), {:pending_import, contract_creation_block_number}})

    unless Block.indexed?(contract_creation_block_number) do
      # Change `1` to specific label when `priority` field becomes `Ecto.Enum`.
      MissingBlockRange.add_ranges_by_block_numbers([contract_creation_block_number], 1)
    end

    :ok
  end

  defp find_contract_creation_block_number(block_ranges, address_hash) do
    find_contract_creation_block_number(block_ranges, address_hash, nil, 0)
  end

  defp find_contract_creation_block_number(_block_ranges, _address_hash, _candidate, steps)
       when steps >= @max_search_steps,
       do: :not_known

  defp find_contract_creation_block_number(
         %{left: left, right: right, zero_blocks: zero_blocks},
         _address_hash,
         candidate,
         _steps
       )
       when left >= right,
       do: if(candidate_verified?(candidate, zero_blocks), do: candidate, else: :not_known)

  defp find_contract_creation_block_number(block_ranges, address_hash, candidate, steps) do
    json_rpc_named_arguments = Application.get_env(:explorer, :json_rpc_named_arguments)

    medium_position = div(block_ranges.left + block_ranges.right, 2)

    params = %{block_quantity: integer_to_quantity(medium_position), address: to_string(address_hash)}

    id_to_params = id_to_params([params])

    case read_nonce(params, id_to_params, json_rpc_named_arguments) do
      {:ok, 0} ->
        zero_blocks = MapSet.put(Map.get(block_ranges, :zero_blocks, MapSet.new()), medium_position)

        find_contract_creation_block_number(
          %{block_ranges | left: medium_position + 1, zero_blocks: zero_blocks},
          address_hash,
          candidate,
          steps + 1
        )

      {:ok, nonce} when nonce > 0 ->
        if medium_position == Map.get(block_ranges, :readable_floor) do
          :not_known
        else
          find_contract_creation_block_number(
            %{block_ranges | right: medium_position},
            address_hash,
            medium_position,
            steps + 1
          )
        end

      {:unavailable, floor} ->
        next_left = max(block_ranges.left, floor || medium_position + 1)
        next_left = if next_left <= medium_position, do: medium_position + 1, else: next_left

        find_contract_creation_block_number(
          %{block_ranges | left: next_left, readable_floor: floor || Map.get(block_ranges, :readable_floor)},
          address_hash,
          candidate,
          steps + 1
        )

      {:error, _reason} ->
        :not_known
    end
  end

  defp read_nonce(params, id_to_params, json_rpc_named_arguments) do
    request = params |> Map.put(:id, 0) |> Nonce.request()

    case request |> json_rpc(json_rpc_named_arguments) |> nonce_result(id_to_params) do
      {:ok, nonce} ->
        {:ok, nonce}

      {:error, reason} ->
        if age_error?(reason) do
          case archive_named_arguments(json_rpc_named_arguments) do
            nil ->
              {:unavailable, earliest_available(reason)}

            archive ->
              case request |> json_rpc(archive) |> nonce_result(id_to_params) do
                {:ok, nonce} ->
                  {:ok, nonce}

                {:error, archive_reason} ->
                  if age_error?(archive_reason),
                    do: {:unavailable, earliest_available(archive_reason)},
                    else: {:error, archive_reason}
              end
          end
        else
          {:error, reason}
        end
    end
  end

  defp nonce_result({:ok, response}, id_to_params) do
    response =
      if is_map(response) and Map.has_key?(response, :error),
        do: Map.put(response, :id, 0),
        else: %{id: 0, result: response}

    case Nonce.from_response(response, id_to_params) do
      {:ok, %{nonce: nonce}} -> {:ok, nonce}
      other -> other
    end
  end

  defp nonce_result({:error, reason}, _id_to_params), do: {:error, reason}

  defp archive_named_arguments(json_rpc_named_arguments) do
    options = Keyword.get(json_rpc_named_arguments, :transport_options, [])
    archive_urls = Keyword.get(options, :fallback_urls, [])

    case archive_urls do
      [] ->
        nil

      urls ->
        Keyword.put(
          json_rpc_named_arguments,
          :transport_options,
          options |> Keyword.put(:urls, urls) |> Keyword.put(:fallback_urls, [])
        )
    end
  end

  defp age_error?(%{code: -32_000, message: message}) when is_binary(message) do
    String.contains?(String.downcase(message), [
      "pruned",
      "version does not exist",
      "missing height",
      "earliest available",
      "historical state"
    ])
  end

  defp age_error?(_), do: false

  defp earliest_available(%{message: message}) when is_binary(message) do
    case Regex.run(~r/earliest available(?: is)?\s+(\d+)/i, message) do
      [_, height] -> String.to_integer(height)
      _ -> nil
    end
  end

  defp earliest_available(_), do: nil

  defp begin_lookup(address_hash) do
    key = address_cache_name(address_hash)
    now = System.monotonic_time(:millisecond)

    case :ets.lookup(@table_name, key) do
      [] ->
        :ets.insert_new(@table_name, {key, :in_progress})

      [{^key, {:retry_after, at}}] ->
        if at <= now do
          :ets.insert(@table_name, {key, :in_progress})
          true
        else
          false
        end

      _ ->
        false
    end
  end

  defp retry_after, do: System.monotonic_time(:millisecond) + @retry_after_ms

  defp candidate_verified?(0, _zero_blocks), do: true
  defp candidate_verified?(nil, _zero_blocks), do: false
  defp candidate_verified?(candidate, zero_blocks), do: MapSet.member?(zero_blocks, candidate - 1)

  @impl true
  def init([]) do
    :ets.new(@table_name, [
      :set,
      :named_table,
      :public,
      read_concurrency: true,
      write_concurrency: true
    ])

    {:ok, %{}}
  end

  @impl true
  def handle_cast({:fetch, address}, state) do
    fetch_contract_creator_address_hash(address.hash)

    {:noreply, state}
  end

  def handle_cast({:imported, imported}, state) do
    imported_block_numbers =
      imported
      |> Map.get(:blocks, [])
      |> Enum.map(&Map.get(&1, :number))

    if !Enum.empty?(imported_block_numbers) do
      cache_key = @pending_blocks_cache_key
      # credo:disable-for-next-line Credo.Check.Refactor.Nesting
      case pending_blocks_cache() do
        [{^cache_key, pending_blocks}] ->
          update_pending_contract_creator_blocks(pending_blocks, imported_block_numbers, imported)

        [] ->
          :ok
      end
    end

    {:noreply, state}
  end

  defp address_cache_name(address_hash) do
    to_string(address_hash)
  end

  # Retrieves the cached list of blocks where contract creator lookup is pending from the ETS table.

  # The function looks up the ETS table using the key `"pending_blocks"` and returns
  # a list of tuples where each tuple contains a string (representing the block identifier)
  # and a list of maps (representing the block data).

  # ## Returns

  # - `[{String.t(), [map()]}]`: A list of tuples containing block identifiers and their associated data.
  @spec pending_blocks_cache() :: [{String.t(), [map()]}]
  defp pending_blocks_cache, do: :ets.lookup(@table_name, @pending_blocks_cache_key)

  @doc """
  Asynchronously updates value of ETS cache :contract_creator_lookup for key "pending_blocks":
  removes block from the cache since the block has been imported.

  The importer does not wait: a creator search in this process can take longer than a call may last.
  """
  @spec async_update_cache_of_contract_creator_on_demand(map()) :: :ok
  def async_update_cache_of_contract_creator_on_demand(imported) do
    GenServer.cast(__MODULE__, {:imported, Map.take(imported, [:blocks])})
  end

  defp update_pending_contract_creator_blocks([], _imported_block_numbers, _imported), do: []

  defp update_pending_contract_creator_blocks(pending_blocks, imported_block_numbers, imported) do
    pending_blocks
    |> Enum.filter(&(&1.block_number in imported_block_numbers))
    |> Enum.uniq_by(& &1.block_number)
    |> Enum.each(fn pending_block ->
      contract_creation_block = find_contract_creation_block_in_imported(imported, pending_block.block_number)
      async_import_internal_transactions(%{blocks: [contract_creation_block]}, true)
    end)

    updated_pending_block_numbers =
      Enum.filter(pending_blocks, fn pending_block ->
        if Enum.member?(imported_block_numbers, pending_block.block_number) do
          # todo: emit event that contract creator updated for the contract. This was the purpose keeping address_hash_string in that cache key.
          :ets.delete(@table_name, pending_block.address_hash_string)
          false
        else
          true
        end
      end)

    :ets.insert(
      @table_name,
      {@pending_blocks_cache_key, updated_pending_block_numbers}
    )
  end

  defp find_contract_creation_block_in_imported(imported, contract_creation_block_number) do
    Enum.find(imported[:blocks], fn %Explorer.Chain.Block{number: block_number} ->
      block_number == contract_creation_block_number
    end)
  end
end
