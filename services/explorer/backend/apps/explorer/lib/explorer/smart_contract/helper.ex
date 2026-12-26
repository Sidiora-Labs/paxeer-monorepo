defmodule Explorer.SmartContract.Helper do
  @moduledoc """
  SmartContract helper functions
  """

  alias Explorer.{Chain, Helper}
  alias Explorer.Chain.{Address, Hash, SmartContract}
  alias Explorer.Chain.Address.DetailLookup
  alias Explorer.Chain.SmartContract.Proxy
  alias Explorer.Chain.SmartContract.Proxy.Models.Implementation
  alias Explorer.Helper, as: ExplorerHelper
  alias Explorer.SmartContract.{Reader, Writer}
  alias Explorer.SmartContract.Solidity.PublishHelper
  alias Explorer.ThirdPartyIntegrations.Sourcify

  @api_true [api?: true]

  @doc "Schedules the optional source check once per address in five minutes."
  def trigger_sourcify_check(address_hash_string) do
    key = {:sourcify, String.downcase(address_hash_string)}
    now = System.monotonic_time(:millisecond)

    if Application.get_env(:explorer, Sourcify)[:enabled] do
      ConCache.isolated(DetailLookup, key, fn ->
        case ConCache.get(DetailLookup, key) do
          {:cooldown, until} when until > now ->
            :ok

          _ ->
            ConCache.put(DetailLookup, key, %ConCache.Item{value: {:cooldown, now + 30_000}, ttl: 30_000})

            Task.Supervisor.start_child(Explorer.TaskSupervisor, fn ->
              PublishHelper.sourcify_check(address_hash_string)
            end)
        end
      end)
    end
  end

  def queryable_method?(method) do
    method["constant"] || method["stateMutability"] == "view" || method["stateMutability"] == "pure"
  end

  def constructor?(function), do: function["type"] == "constructor"

  def event?(function), do: function["type"] == "event"

  def error?(function), do: function["type"] == "error"

  @doc """
    Checks whether the function which is not queryable can be considered as read
    function or not.
  """
  @spec read_with_wallet_method?(%{}) :: true | false
  def read_with_wallet_method?(function),
    do:
      !error?(function) && !event?(function) && !constructor?(function) &&
        !empty_outputs?(function) && !Writer.write_function?(function)

  def empty_outputs?(function), do: is_nil(function["outputs"]) || function["outputs"] == []

  def payable?(function), do: function["stateMutability"] == "payable" || function["payable"]

  def nonpayable?(function) do
    if function["type"] do
      function["stateMutability"] == "nonpayable" ||
        (!function["payable"] && !function["constant"] && !function["stateMutability"])
    else
      false
    end
  end

  def add_contract_code_md5(%{address_hash: address_hash_string} = attrs) when is_binary(address_hash_string) do
    with {:ok, address_hash} <- Chain.string_to_address_hash(address_hash_string),
         {:ok, address} <- Chain.hash_to_address(address_hash) do
      attrs_extend_with_contract_code_md5(attrs, address)
    else
      _ -> attrs
    end
  end

  def add_contract_code_md5(%{address_hash: address_hash} = attrs) do
    case Chain.hash_to_address(address_hash) do
      {:ok, address} ->
        attrs_extend_with_contract_code_md5(attrs, address)

      _ ->
        attrs
    end
  end

  def add_contract_code_md5(attrs), do: attrs

  @doc """
  Calculates MD5 hash of given binary.
  """
  @spec md5(binary()) :: String.t()
  def md5(bytes) do
    :md5
    |> :crypto.hash(bytes)
    |> Base.encode16(case: :lower)
  end

  defp attrs_extend_with_contract_code_md5(attrs, address) do
    if address.contract_code do
      contract_code_md5 = md5(address.contract_code.bytes)

      attrs
      |> Map.put_new(:contract_code_md5, contract_code_md5)
    else
      attrs
    end
  end

  @doc """
  Escapes only <, > and & symbols
  """
  @spec escape_minimal(any()) :: any()
  def escape_minimal(input) when is_binary(input) do
    input
    # should always be the first to replace
    |> String.replace("&", "&amp;")
    |> String.replace("<", "&lt;")
    |> String.replace(">", "&gt;")
  end

  def escape_minimal(other), do: other

  def sol_file?(filename) do
    case List.last(String.split(String.downcase(filename), ".")) do
      "sol" ->
        true

      _ ->
        false
    end
  end

  def json_file?(filename) do
    case List.last(String.split(String.downcase(filename), ".")) do
      "json" ->
        true

      _ ->
        false
    end
  end

  @doc """
  Prepares the bytecode for a microservice by processing the given body, creation input, and deployed bytecode.

  ## Parameters

    - body: The body of the request or data to be processed.
    - creation_input: The input data used during the creation of the smart contract.
    - deployed_bytecode: The bytecode of the deployed smart contract.

  ## Returns

  The processed bytecode ready for the microservice.
  """
  @spec prepare_bytecode_for_microservice(map(), binary() | nil, binary() | nil) :: map()
  def prepare_bytecode_for_microservice(body, creation_input, deployed_bytecode)

  def prepare_bytecode_for_microservice(body, creation_input, deployed_bytecode) when is_nil(creation_input) do
    if Application.get_env(:explorer, :chain_type) == :zksync do
      body
      |> Map.put("code", deployed_bytecode)
    else
      body
      |> Map.put("bytecodeType", "DEPLOYED_BYTECODE")
      |> Map.put("bytecode", deployed_bytecode)
    end
  end

  def prepare_bytecode_for_microservice(body, creation_bytecode, _deployed_bytecode) do
    body
    |> Map.put("bytecodeType", "CREATION_INPUT")
    |> Map.put("bytecode", creation_bytecode)
  end

  def cast_libraries(map) do
    map |> Map.values() |> List.first() |> cast_libraries(map)
  end

  def cast_libraries(value, map) when is_map(value),
    do:
      map
      |> Map.values()
      |> Enum.reduce(%{}, fn map, acc -> Map.merge(acc, map) end)

  def cast_libraries(_value, map), do: map

  def contract_creation_input(address_hash) do
    case Chain.smart_contract_creation_transaction_bytecode(address_hash) do
      %{init: init, created_contract_code: _created_contract_code} ->
        init

      _ ->
        nil
    end
  end

  @doc """
    Returns a tuple: `{creation_bytecode, deployed_bytecode, metadata}` where `metadata` is a map:
      {
        "blockNumber": "string",
        "chainId": "string",
        "contractAddress": "string",
        "creationCode": "string",
        "deployer": "string",
        "runtimeCode": "string",
        "transactionHash": "string",
        "transactionIndex": "string"
      }

    Metadata will be sent to a verifier microservice
  """
  @spec fetch_data_for_verification(binary() | Hash.t()) :: {binary() | nil, binary(), map()}
  def fetch_data_for_verification(address_hash, deployed_bytecode \\ nil) do
    deployed_bytecode = deployed_bytecode || Chain.smart_contract_bytecode(address_hash)

    metadata = %{
      "contractAddress" => to_string(address_hash),
      "runtimeCode" => to_string(deployed_bytecode),
      "chainId" => Application.get_env(:block_scout_web, :chain_id)
    }

    if Application.get_env(:explorer, :chain_type) == :zksync do
      {nil, deployed_bytecode, metadata}
    else
      case SmartContract.creation_transaction_with_bytecode(address_hash) do
        %{init: init, transaction: transaction} ->
          {init, deployed_bytecode, transaction |> transaction_to_metadata(init) |> Map.merge(metadata)}

        %{init: init, internal_transaction: internal_transaction} ->
          {init, deployed_bytecode,
           internal_transaction |> internal_transaction_to_metadata(init) |> Map.merge(metadata)}

        _ ->
          {nil, deployed_bytecode, metadata}
      end
    end
  end

  defp transaction_to_metadata(transaction, init) do
    %{
      "blockNumber" => to_string(transaction.block_number),
      "transactionHash" => to_string(transaction.hash),
      "transactionIndex" => to_string(transaction.index),
      "deployer" => to_string(transaction.from_address_hash),
      "creationCode" => to_string(init)
    }
  end

  defp internal_transaction_to_metadata(internal_transaction, init) do
    %{
      "blockNumber" => to_string(internal_transaction.block_number),
      "transactionHash" => to_string(internal_transaction.transaction_hash),
      "transactionIndex" => to_string(internal_transaction.transaction_index),
      "deployer" => to_string(internal_transaction.from_address_hash),
      "creationCode" => to_string(init)
    }
  end

  @doc """
    Prepare license type for verification.
  """
  @spec prepare_license_type(any()) :: atom() | integer() | binary() | nil
  def prepare_license_type(atom_or_integer) when is_atom(atom_or_integer) or is_integer(atom_or_integer),
    do: atom_or_integer

  def prepare_license_type(binary) when is_binary(binary), do: Helper.parse_integer(binary) || binary
  def prepare_license_type(_), do: nil

  @doc """
  Detail pages refresh recent results in the background. Missing or old
  results wait for discovery up to the page budget.
  """
  @spec pre_fetch_implementations(Address.t()) :: Implementation.t() | nil
  def pre_fetch_implementations(%Address{hash: hash, smart_contract: %SmartContract{address_hash: other}})
      when hash != other, do: nil

  def pre_fetch_implementations(%Address{} = address) do
    if Address.smart_contract?(address) do
      address
      |> detail_implementation()
      |> Chain.select_repo(@api_true).preload(Implementation.proxy_implementations_addresses_association())
    end
  end

  defp detail_implementation(%Address{hash: hash} = address) do
    cached = Implementation.get_proxy_implementations(hash, @api_true)
    config = Application.fetch_env!(:explorer, :proxy)
    updated_at = cached && cached.updated_at
    wait? = old_result?(updated_at, config)

    if (wait? or Implementation.check_implementation_refetch_necessity(updated_at)) and
         possible_proxy?(address, cached) do
      deadline =
        System.monotonic_time(:millisecond) + Keyword.get(config, :implementation_data_first_fetch_timeout, 500)

      pid = DetailLookup.start({:proxy, hash}, config[:implementation_data_fetching_timeout], fn -> refresh(hash) end)

      if wait? and DetailLookup.wait(pid, deadline) == :finished do
        Implementation.get_proxy_implementations(hash, []) || cached
      else
        cached
      end
    else
      cached
    end
  end

  defp old_result?(nil, _config), do: true

  defp old_result?(updated_at, config) do
    DateTime.diff(DateTime.utc_now(), updated_at, :millisecond) >=
      Keyword.get(config, :implementation_data_max_age, :timer.minutes(10))
  end

  # Keep known proxies, delegation designators and unverified contracts eligible.
  defp possible_proxy?(_, %Implementation{address_hashes: [_ | _]}), do: true
  defp possible_proxy?(%Address{contract_code: %{bytes: <<0xEF, 1, 0, _::160>>}}, _), do: true

  defp possible_proxy?(
         %Address{
           smart_contract: %SmartContract{metadata_from_verified_bytecode_twin: twin},
           contract_code: %{bytes: bytes}
         },
         _
       )
       when twin != true do
    delegates?(bytes)
  end

  defp possible_proxy?(_, _), do: true

  # CALLCODE and DELEGATECALL can execute another contract in this address's context.
  # Skip PUSH data so a literal containing either opcode does not trigger discovery.
  defp delegates?(<<op, _::binary>>) when op in [0xF2, 0xF4], do: true

  defp delegates?(<<op, rest::binary>>) when op in 0x60..0x7F do
    size = op - 0x5F

    case rest do
      <<_::binary-size(size), tail::binary>> -> delegates?(tail)
      _ -> false
    end
  end

  defp delegates?(<<_, rest::binary>>), do: delegates?(rest)
  defp delegates?(<<>>), do: false

  defp refresh(hash) do
    # Another request may have completed between the page read and acquiring the lock.
    updated_at = Implementation.get_proxy_implementation_updated_at(hash, [])
    config = Application.fetch_env!(:explorer, :proxy)

    if (Implementation.check_implementation_refetch_necessity(updated_at) or
          old_result?(updated_at, config)) and
         Proxy.fetch_implementation_address_hash(hash, @api_true) == :error do
      :error
    else
      :ok
    end
  end

  @doc """
  Checks if given address is proxy smart contract
  """
  @spec address_is_proxy?(Address.t(), list()) :: boolean()
  def address_is_proxy?(address, options \\ [])

  def address_is_proxy?(%Address{smart_contract: %SmartContract{} = smart_contract}, options) do
    Proxy.proxy_contract?(smart_contract, options)
  end

  def address_is_proxy?(%Address{smart_contract: _}, _), do: false

  @doc """
  Gets binary hash string from contract's getter.
  """
  @spec get_binary_string_from_contract_getter(binary(), binary(), SmartContract.abi(), list()) ::
          binary() | [binary()] | nil | :error
  def get_binary_string_from_contract_getter(signature, address_hash_string, abi, params \\ []) do
    binary_hash =
      case Reader.query_contract(
             address_hash_string,
             abi,
             %{
               "#{signature}" => params
             },
             false
           ) do
        %{^signature => {:ok, [result]}} ->
          result

        %{^signature => {:error, _error}} ->
          :error

        _ ->
          nil
      end

    case binary_hash do
      <<"0x", encoded::binary>> = value when byte_size(encoded) > 0 ->
        if rem(byte_size(encoded), 2) == 0 and Regex.match?(~r/\A[0-9a-fA-F]+\z/, encoded) do
          value
        else
          "0x" <> Base.encode16(value, case: :lower)
        end

      bytes when is_binary(bytes) ->
        "0x" <> Base.encode16(bytes, case: :lower)

      other ->
        ExplorerHelper.add_0x_prefix(other)
    end
  end
end
