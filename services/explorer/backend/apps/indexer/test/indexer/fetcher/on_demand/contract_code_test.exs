Code.require_file("test_environment.exs", __DIR__)

defmodule Indexer.Fetcher.OnDemand.ContractCodeTest do
  use EthereumJSONRPC.Case, async: false
  use Explorer.DataCase

  import Mox

  alias Explorer.Chain.{Address, Data, Hash}
  alias Explorer.Chain.SmartContract.Proxy.EIP7702
  alias Explorer.Chain.SmartContract.Proxy.Models.Implementation
  alias Explorer.Chain.Events.Subscriber
  alias Explorer.Chain.Fetcher.CheckBytecodeMatchingOnDemand
  alias Explorer.Utility.{AddressContractCodeFetchAttempt, RateLimiter}
  alias Explorer.Utility.Hammer.ETS
  alias Indexer.Fetcher.OnDemand.ContractCode, as: ContractCodeOnDemand
  alias Indexer.Fetcher.OnDemand.ContractCreator, as: ContractCreatorOnDemand
  @moduletag :capture_log

  setup :set_mox_global

  setup :verify_on_exit!

  setup %{json_rpc_named_arguments: json_rpc_named_arguments} do
    mocked_json_rpc_named_arguments = Keyword.put(json_rpc_named_arguments, :transport, EthereumJSONRPC.Mox)

    start_supervised!({Task.Supervisor, name: Indexer.TaskSupervisor})
    start_supervised!({ContractCodeOnDemand, [mocked_json_rpc_named_arguments, [name: ContractCodeOnDemand]]})
    start_supervised!({ContractCreatorOnDemand, name: ContractCreatorOnDemand})

    %{json_rpc_named_arguments: mocked_json_rpc_named_arguments}
  end

  describe "update behaviour" do
    setup do
      Subscriber.to(:fetched_bytecode, :on_demand)

      :ok
    end

    test "address broadcasts fetched code" do
      address = insert(:address)
      address_hash = address.hash
      string_address_hash = to_string(address.hash)

      contract_code = "0x6080"

      eth_get_code_expectation(string_address_hash, contract_code)

      fetch_and_wait(address)

      address = assert(Repo.get(Address, address_hash))
      refute is_nil(address.contract_code)

      assert is_nil(Repo.get(AddressContractCodeFetchAttempt, address_hash))

      assert_receive({:chain_event, :fetched_bytecode, :on_demand, [^address_hash, ^contract_code]})
    end

    test "don't run the update on the address with non-empty nonce" do
      address = insert(:address, nonce: 2)
      address_hash = address.hash

      fetch_and_wait(address)

      address = assert(Repo.get(Address, address_hash))
      assert is_nil(address.contract_code)

      attempts = Repo.get(AddressContractCodeFetchAttempt, address_hash)
      assert is_nil(attempts)

      refute_receive({:chain_event, :fetched_bytecode, :on_demand, [^address_hash, "0x"]})
    end

    test "updates address_contract_code_fetch_attempts table" do
      address = insert(:address)
      address_hash = address.hash
      string_address_hash = to_string(address.hash)

      eth_get_code_expectation(string_address_hash, "0x")

      fetch_and_wait(address)

      address = assert(Repo.get(Address, address_hash))
      assert is_nil(address.contract_code)

      attempts = Repo.get(AddressContractCodeFetchAttempt, address_hash)
      assert attempts.retries_number == 1

      refute_receive({:chain_event, :fetched_bytecode, :on_demand, [^address_hash, "0x"]})
    end

    test "updates contract_code after 2nd attempt" do
      Indexer.Fetcher.OnDemand.TestEnvironment.preserve(:indexer, ContractCodeOnDemand)
      Application.put_env(:indexer, ContractCodeOnDemand, threshold: 30_000)

      address = insert(:address)
      address_hash = address.hash
      string_address_hash = to_string(address.hash)

      eth_get_code_expectation(string_address_hash, "0x")

      fetch_and_wait(address)

      address = assert(Repo.get(Address, address_hash))
      assert is_nil(address.contract_code)

      attempts = Repo.get(AddressContractCodeFetchAttempt, address_hash)
      assert attempts.retries_number == 1

      refute_receive({:chain_event, :fetched_bytecode, :on_demand, [^address_hash, "0x"]})

      contract_code = "0x6080"

      # A fresh failure is still in backoff.

      fetch_and_wait(address)

      address = assert(Repo.get(Address, address_hash))
      assert is_nil(address.contract_code)

      refute is_nil(Repo.get(AddressContractCodeFetchAttempt, address_hash))

      refute_receive({:chain_event, :fetched_bytecode, :on_demand, [^address_hash, ^contract_code]})

      expire_retry(address_hash)

      eth_get_code_expectation(string_address_hash, contract_code)

      fetch_and_wait(address)

      address = assert(Repo.get(Address, address_hash))
      refute is_nil(address.contract_code)

      assert is_nil(Repo.get(AddressContractCodeFetchAttempt, address_hash))

      assert_receive({:chain_event, :fetched_bytecode, :on_demand, [^address_hash, ^contract_code]})
    end

    test "updates code for eip7702 address" do
      Indexer.Fetcher.OnDemand.TestEnvironment.preserve(:indexer, ContractCodeOnDemand)
      Application.put_env(:indexer, ContractCodeOnDemand, threshold: 30_000)

      address = insert(:address)
      address_hash = address.hash
      string_address_hash = to_string(address.hash)

      test_cases = [
        {"0x", 1},
        {"0x", 2},
        {"0xef0100aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", 0},
        {"0xef0100aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", 1},
        {"0xef0100bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", 0},
        {"0xef0100bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", 1},
        {"0xef0100bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", 2},
        {"0x", 0},
        {"0x", 1}
      ]

      test_cases
      |> Enum.map(fn {code, attempts_number} ->
        eth_get_code_expectation(string_address_hash, code)

        code = code |> Data.cast() |> elem(1)

        address = assert(Repo.get(Address, address_hash))
        expire_retry(address_hash)
        fetch_and_wait(address)

        address = assert(Repo.get(Address, address_hash))

        if Data.empty?(code) do
          assert is_nil(address.contract_code)
        else
          assert address.contract_code == code
        end

        attempts = Repo.get(AddressContractCodeFetchAttempt, address_hash)

        if attempts_number == 0 do
          assert is_nil(attempts)
        else
          assert attempts.retries_number == attempts_number
        end

        proxy_implementations = Implementation.get_proxy_implementations(address_hash)

        if Data.empty?(code) do
          assert is_nil(proxy_implementations)
        else
          {:ok, address_hashes} = EIP7702.quick_resolve_implementations(address)

          assert proxy_implementations.proxy_address_hash == address_hash
          assert proxy_implementations.proxy_type == :eip7702
          assert proxy_implementations.address_hashes == address_hashes
          assert proxy_implementations.names == [nil]
        end
      end)
    end

    for marker <- [-1, 0] do
      test "comparison marker #{marker} leaves missing code and its retry eligible" do
        start_supervised!(CheckBytecodeMatchingOnDemand)
        Indexer.Fetcher.OnDemand.TestEnvironment.preserve(:explorer, RateLimiter)
        Indexer.Fetcher.OnDemand.TestEnvironment.preserve(:indexer, ContractCodeOnDemand)
        Application.put_env(:indexer, ContractCodeOnDemand, threshold: 30_000)
        scale = :timer.hours(1)
        config = Application.fetch_env!(:explorer, RateLimiter)
        limits = Keyword.merge(config, enabled: true, storage: :ets, hammer_backend_module: ETS)
        Application.put_env(:explorer, RateLimiter, put_in(limits, [:on_demand, :time_interval_limit], scale))
        unless Process.whereis(RateLimiter), do: start_supervised!(RateLimiter)

        address = insert(:address)
        hash = address.hash
        ip = "192.0.2.#{2 + unquote(marker)}"
        key = "#{Application.get_env(:block_scout_web, :chain_id)}_#{ip}_on_demand"
        Repo.insert!(%AddressContractCodeFetchAttempt{address_hash: hash, retries_number: unquote(marker)})
        assert is_nil(AddressContractCodeFetchAttempt.get_retries_number(hash))
        eth_get_code_expectation(to_string(hash), "0x")
        fetch_and_wait(address, ip)
        assert {1, _} = AddressContractCodeFetchAttempt.get_retries_number(hash)
        assert ETS.get(key, scale) == 1
        refute_received {:chain_event, :fetched_bytecode, _, _}

        expire_retry(hash)
        eth_get_code_expectation(to_string(hash), "0x60806040")
        fetch_and_wait(address, ip)
        assert ETS.get(key, scale) == 2
        assert :ets.info(CheckBytecodeMatchingOnDemand, :size) == 0
        assert Data.to_string(Repo.reload!(address).contract_code) == "0x60806040"
        refute Repo.get(AddressContractCodeFetchAttempt, hash)
        assert_received {:chain_event, :fetched_bytecode, :on_demand, [^hash, "0x60806040"]}
        refute_received {:chain_event, :fetched_bytecode, _, _}
      end
    end

    # The server handles the state request after the preceding cast from this process.
    defp fetch_and_wait(address, caller \\ nil) do
      assert :ok = ContractCodeOnDemand.trigger_fetch(caller, address)
      :sys.get_state(ContractCodeOnDemand)
    end

    defp expire_retry(hash) do
      Repo.update_all(from(a in AddressContractCodeFetchAttempt, where: a.address_hash == ^hash),
        set: [updated_at: DateTime.add(DateTime.utc_now(), -300, :second)]
      )
    end
  end

  describe "get_or_fetch_bytecode/1" do
    test "returns code from DB without RPC when present" do
      code = Data.cast("0x6080") |> elem(1)
      address = insert(:address, contract_code: code)

      # No RPC expectations set: will fail if RPC is called.
      assert {:ok, ^code} = ContractCodeOnDemand.get_or_fetch_bytecode(address.hash)

      # Ensure fetch attempts not created
      assert is_nil(Repo.get(AddressContractCodeFetchAttempt, address.hash))

      # Ensure code unchanged in DB
      assert Repo.get(Address, address.hash).contract_code == code
    end

    test "fetches from RPC when code not in DB and returns it, broadcasting event" do
      Subscriber.to(:fetched_bytecode, :on_demand)

      address = insert(:address)
      address_hash = address.hash
      string_address_hash = to_string(address.hash)

      contract_code_hex = "0x6080"

      eth_get_code_expectation(string_address_hash, contract_code_hex)

      code = Data.cast(contract_code_hex) |> elem(1)

      assert {:ok, ^code} = ContractCodeOnDemand.get_or_fetch_bytecode(address_hash)

      # DB updated
      assert Repo.get(Address, address_hash).contract_code == code

      # No attempts record left
      assert is_nil(Repo.get(AddressContractCodeFetchAttempt, address_hash))

      # Broadcast happened
      assert_receive({:chain_event, :fetched_bytecode, :on_demand, [^address_hash, ^contract_code_hex]})
    end

    test "returns :error and increments attempts when RPC returns empty code" do
      address = insert(:address)
      address_hash = address.hash
      string_address_hash = to_string(address.hash)

      eth_get_code_expectation(string_address_hash, "0x")

      assert :error = ContractCodeOnDemand.get_or_fetch_bytecode(address_hash)

      # DB not updated, attempts incremented
      assert is_nil(Repo.get(Address, address_hash).contract_code)
      attempts = Repo.get(AddressContractCodeFetchAttempt, address_hash)
      assert attempts.retries_number == 1
    end

    test "returns :error when address is not found" do
      # Build a random address hash that is not in DB
      {:ok, random_hash} = Hash.Address.cast(<<1::160>>)
      assert :error = ContractCodeOnDemand.get_or_fetch_bytecode(random_hash)
    end
  end

  defp eth_get_code_expectation(string_address_hash, contract_code) do
    EthereumJSONRPC.Mox
    |> expect(:json_rpc, fn [
                              %{
                                id: id,
                                jsonrpc: "2.0",
                                method: "eth_getCode",
                                params: [^string_address_hash, "latest"]
                              }
                            ],
                            _ ->
      {:ok, [%{id: id, result: contract_code}]}
    end)
  end
end
