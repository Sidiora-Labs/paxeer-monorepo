defmodule Explorer.Chain.Fetcher.CheckBytecodeMatchingOnDemandTest do
  use Explorer.DataCase

  import Mox

  alias Explorer.Chain.{Address, Data, SmartContract}
  alias Explorer.Chain.Cache.Accounts
  alias Explorer.Chain.Events.Subscriber
  alias Explorer.Chain.Fetcher.{CheckBytecodeMatchingOnDemand, ContractCodeSweep}
  alias Explorer.Chain.SmartContract.Proxy.Models.Implementation
  alias Explorer.Migrator.MigrationStatus
  alias Explorer.SmartContract.Helper
  alias Explorer.SmartContract.Solidity.{Publisher, Verifier}
  alias Explorer.TestHelper
  alias Explorer.Utility.AddressContractCodeFetchAttempt
  alias ExUnit.CaptureLog

  @replacement "0x" <> String.duplicate("60", 51)
  @old "0x" <> String.duplicate("61", 123)

  setup :set_mox_global
  setup :verify_on_exit!

  setup do
    original = Application.fetch_env!(:explorer, :json_rpc_named_arguments)
    on_exit(fn -> Application.put_env(:explorer, :json_rpc_named_arguments, original) end)
    Application.put_env(:explorer, :json_rpc_named_arguments, transport: EthereumJSONRPC.Mox, transport_options: [])
    start_supervised!(CheckBytecodeMatchingOnDemand)
    Subscriber.to(:fetched_bytecode, :on_demand)
    Subscriber.to(:changed_bytecode, :on_demand)
    :ok
  end

  test "a page returns the old twin immediately and loses it and the proxy after confirmation" do
    twin = insert(:smart_contract)
    address = insert(:contract_address, fetched_coin_balance: 42)
    hash = address.hash
    proxy(hash)
    Accounts.update([address])
    assert Enum.any?(Accounts.all(), &(&1.hash == hash))

    reply(hash, @replacement)
    reply(hash, @replacement)
    assert {:ok, page} = Address.find_contract_address(hash)
    assert page.smart_contract.name == twin.name
    assert page.smart_contract.abi == twin.abi
    assert page.proxy_implementations.proxy_type == :eip1967
    assert_receive {:read, ^hash, first}, 1_000
    assert Repo.get!(Address, hash).contract_code == address.contract_code
    assert_receive {:read, ^hash, second}, 4_000
    assert second - first >= 2_000
    assert_receive {:chain_event, :fetched_bytecode, :on_demand, [^hash, @replacement]}, 1_000

    assert {:ok, page} = Address.find_contract_address(hash)
    assert Data.to_string(page.contract_code) == @replacement
    assert is_nil(page.smart_contract)
    assert is_nil(page.proxy_implementations)
    assert Accounts.all() == []
    drain()
  end

  test "unchanged code needs one read per day and leaves implementations alone" do
    %{hash: hash} = insert(:contract_address, contract_code: @old)
    proxy(hash)
    reply(hash, @old)
    visit(hash)
    visit(hash)
    assert_received {:read, ^hash, _}
    assert Repo.get!(Implementation, hash)
    assert is_nil(AddressContractCodeFetchAttempt.get_retries_number(hash))

    Repo.update_all(AddressContractCodeFetchAttempt, set: [updated_at: yesterday()])
    reply(hash, @old)
    visit(hash)
    assert_received {:read, ^hash, _}
    refute_received {:chain_event, :fetched_bytecode, _, _}
  end

  for {title, responses} <- [
        {"empty", ["0x"]},
        {"three bytes", ["0x010203"]},
        {"malformed", ["0x123456789"]},
        {"RPC error", [:error]},
        {"disagreement", [@replacement, @old]},
        {"empty confirmation", [@replacement, "0x"]},
        {"failed confirmation", [@replacement, :error]}
      ] do
    test "#{title} preserves both code and implementation" do
      %{hash: hash} = address = insert(:contract_address, contract_code: @old)
      proxy(hash)
      Enum.each(unquote(responses), &reply(hash, &1))
      visit(hash)
      visit(hash)
      assert :deferred = CheckBytecodeMatchingOnDemand.check(hash)
      assert_received {:read, ^hash, _}
      assert Repo.get!(Address, hash).contract_code == address.contract_code
      assert Repo.get!(Implementation, hash)
      refute_received {:chain_event, :fetched_bytecode, _, _}
    end
  end

  test "a lagging node cannot replace code or advance a verified check" do
    insert(:block, number: 100)
    address = insert(:contract_address)
    sc = insert(:smart_contract, bytecode_checked_at: yesterday())

    expect(EthereumJSONRPC.Mox, :json_rpc, 2, fn [code, height], _ ->
      {:ok, [%{id: code.id, result: @replacement}, %{id: height.id, result: "0x63"}]}
    end)

    assert :failed = CheckBytecodeMatchingOnDemand.check(address.hash)
    assert :failed = CheckBytecodeMatchingOnDemand.check(sc.address_hash)
    assert Repo.reload!(address).contract_code == address.contract_code
    assert Repo.reload!(sc).bytecode_checked_at == sc.bytecode_checked_at
    refute Repo.reload!(sc).is_changed_bytecode
    refute_received {:chain_event, _, :on_demand, _}
  end

  test "a confirmation behind the indexed head cannot authorize replacement" do
    insert(:block, number: 100)
    address = insert(:contract_address)
    reply(address.hash, @replacement)

    expect(EthereumJSONRPC.Mox, :json_rpc, fn [code, height], _ ->
      {:ok, [%{id: code.id, result: @replacement}, %{id: height.id, result: "0x63"}]}
    end)

    assert :failed = CheckBytecodeMatchingOnDemand.check(address.hash)
    assert Repo.reload!(address).contract_code == address.contract_code
    refute_received {:chain_event, :fetched_bytecode, _, _}
  end

  test "one hundred concurrent requests return while a single node read is blocked" do
    address = insert(:contract_address, contract_code: @old)
    hash = address.hash
    owner = self()

    reply(hash, @old, fn ->
      send(owner, {:waiting, self()})
      assert_receive :resume, 3_000
    end)

    1..100
    |> Task.async_stream(fn _ -> CheckBytecodeMatchingOnDemand.trigger_check(nil, address, nil) end,
      max_concurrency: 100
    )
    |> Enum.each(fn result -> assert result == {:ok, :ok} end)

    assert_receive {:waiting, reader}, 1_000
    send(reader, :resume)
    drain()
    assert_received {:read, ^hash, _}
    refute_received {:read, ^hash, _}
  end

  test "a verified mismatch flags the address without replacing source code or implementation" do
    contract = insert(:smart_contract, bytecode_checked_at: yesterday())
    hash = contract.address_hash
    proxy(hash)
    reply(hash, @replacement)
    reply(hash, @replacement)
    visit(hash)
    assert_received {:chain_event, :changed_bytecode, :on_demand, [^hash]}
    assert Repo.reload!(contract).is_changed_bytecode
    assert Data.to_string(Repo.get!(Address, hash).contract_code) == contract_code_info().bytecode
    assert Repo.get!(Implementation, hash)
    visit(hash)
    refute_received {:chain_event, :fetched_bytecode, _, _}
  end

  test "a verified contract whose code returns clears the warning" do
    contract = insert(:smart_contract, bytecode_checked_at: yesterday(), is_changed_bytecode: true)
    reply(contract.address_hash, contract_code_info().bytecode)
    reply(contract.address_hash, contract_code_info().bytecode)
    visit(contract.address_hash)
    refute Repo.reload!(contract).is_changed_bytecode
    assert_received {:chain_event, :changed_bytecode, :on_demand, [_]}
  end

  test "verification between reads prevents a replacement" do
    address = insert(:contract_address)
    hash = address.hash
    reply(hash, @replacement)
    reply(hash, @replacement, fn -> insert(:smart_contract, address_hash: hash) end)
    visit(hash)
    assert Repo.get_by!(SmartContract, address_hash: hash)
    assert Repo.reload!(address).contract_code == address.contract_code
    refute_received {:chain_event, :fetched_bytecode, _, _}
  end

  test "the verifier compares the corrected runtime and publishes its source" do
    recording = contract_code_info()
    %{hash: hash} = insert(:contract_address, contract_code: @old)
    :transaction |> insert(created_contract_address_hash: hash, input: recording.tx_input) |> with_block(status: :ok)

    candidate = %{
      "name" => recording.name,
      "file_path" => "Storage.sol",
      "abi" => recording.abi,
      "bytecode" => String.trim_leading(recording.tx_input, "0x"),
      "deployedBytecode" => String.trim_leading(recording.bytecode, "0x")
    }

    input = Jason.encode!(%{"sources" => %{"Storage.sol" => %{"content" => recording.source_code}}, "settings" => %{}})
    params = %{"name" => recording.name, "compiler_version" => recording.version}
    verify = fn -> Verifier.verify_standard_json_candidates(hash, params, input, [candidate]) end
    assert {:error, _} = verify.()
    reply(hash, recording.bytecode)
    reply(hash, recording.bytecode)
    visit(hash)
    assert {:ok, %{abi: abi}, attrs} = verify.()
    assert {:ok, contract} = Publisher.publish_smart_contract(hash, Map.merge(params, attrs), abi, true)
    assert contract.contract_source_code == recording.source_code
    assert contract.contract_code_md5 == Helper.md5(Repo.get!(Address, hash).contract_code.bytes)
  end

  test "the sweep skips short code and resumes after the last checkpoint with cumulative totals" do
    insert(:contract_address, contract_code: "0x010203")
    first = insert(:contract_address, contract_code: @old).hash
    second = insert(:contract_address, contract_code: @old).hash
    third = insert(:contract_address, contract_code: @old).hash
    reply(first, @old)
    reply(second, @replacement)
    reply(second, @replacement)
    reply(third, @old)
    enable_sweep()
    start_supervised!(ContractCodeSweep)
    assert_receive {:read, ^first, t1}, 3_000
    :sys.get_state(ContractCodeSweep)
    stop_supervised!(ContractCodeSweep)
    assert MigrationStatus.fetch("contract_code_sweep").meta["cursor"] == to_string(first)
    Application.put_env(:explorer, ContractCodeSweep, enabled: false)
    assert :ignore = ContractCodeSweep.start_link([])
    assert MigrationStatus.get_status("contract_code_sweep") == "started"
    Application.put_env(:explorer, ContractCodeSweep, enabled: true)

    log =
      CaptureLog.capture_log(fn ->
        pid = start_supervised!(ContractCodeSweep)
        ref = Process.monitor(pid)
        assert_receive {:read, ^second, t2}, 3_000
        assert t2 - t1 >= 1_000
        assert_receive {:DOWN, ^ref, :process, ^pid, :normal}, 7_000
      end)

    assert log =~ "read=3 changed=1 failed=0 open=0"
    assert MigrationStatus.get_status("contract_code_sweep") == "completed"
    assert Data.to_string(Repo.get!(Address, second).contract_code) == @replacement
    assert :ignore = ContractCodeSweep.start_link([])
  end

  test "a swept replacement invalidates a negative proxy result before the first verified visit" do
    %{hash: hash} = insert(:contract_address, contract_code: "0x61f2f45000")
    insert(:proxy_implementation, proxy_address_hash: hash, address_hashes: [], names: [])
    delegated = "0x6000f400"
    reply(hash, delegated)
    reply(hash, delegated)
    enable_sweep()
    pid = start_supervised!(ContractCodeSweep)
    ref = Process.monitor(pid)
    assert_receive {:DOWN, ^ref, :process, ^pid, :normal}, 7_000
    assert Data.to_string(Repo.get!(Address, hash).contract_code) == delegated
    refute Repo.get(Implementation, hash)

    # The sweep only replaces code before source verification.
    insert(:smart_contract, address_hash: hash)
    target = insert(:address).hash
    TestHelper.mock_generic_proxy_requests(EthereumJSONRPC.Mox, eip1967: target)
    assert {:ok, %Address{smart_contract: %SmartContract{}} = page} = Address.find_contract_address(hash)
    assert %Implementation{address_hashes: [^target]} = Helper.pre_fetch_implementations(page)
  end

  test "another sweep cannot race an active read or overwrite its checkpoint" do
    enable_sweep()
    first = insert(:contract_address, contract_code: @old).hash
    second = insert(:contract_address, contract_code: @old).hash
    owner = self()

    reply(first, @old, fn ->
      send(owner, :blocked)
      assert_receive :resume, 3_000
    end)

    reply(second, @old)
    one = start_supervised!(ContractCodeSweep)
    {:ok, two} = GenServer.start_link(ContractCodeSweep, [])
    send(one, :next)
    assert_receive :blocked, 3_000
    send(two, :next)
    :sys.get_state(two)
    assert MigrationStatus.fetch("contract_code_sweep").meta["cursor"] == nil
    send(one, :resume)
    :sys.get_state(one)
    assert MigrationStatus.fetch("contract_code_sweep").meta["cursor"] == to_string(first)
    advance(two, 1)
    assert %{"read" => 2, "cursor" => cursor} = MigrationStatus.fetch("contract_code_sweep").meta
    assert cursor == to_string(second)
    GenServer.stop(two)
  end

  defp enable_sweep do
    original = Application.fetch_env!(:explorer, ContractCodeSweep)
    on_exit(fn -> Application.put_env(:explorer, ContractCodeSweep, original) end)
    Application.put_env(:explorer, ContractCodeSweep, enabled: true)
  end

  test "failed checks wait five minutes without changing a verified timestamp" do
    sc = insert(:smart_contract, bytecode_checked_at: yesterday())
    hash = sc.address_hash
    reply(hash, :error)
    assert :failed = CheckBytecodeMatchingOnDemand.check(hash)
    assert Repo.reload!(sc).bytecode_checked_at == sc.bytecode_checked_at
    assert :deferred = CheckBytecodeMatchingOnDemand.check(hash)
    assert is_nil(AddressContractCodeFetchAttempt.get_retries_number(hash))
    age_attempts()
    reply(hash, contract_code_info().bytecode)
    assert :unchanged = CheckBytecodeMatchingOnDemand.check(hash)
    assert DateTime.compare(Repo.reload!(sc).bytecode_checked_at, sc.bytecode_checked_at) == :gt
    assert :skipped = CheckBytecodeMatchingOnDemand.check(hash)
  end

  for flag <- [true, false] do
    test "one stale response cannot flip a warning from #{flag}" do
      sc = insert(:smart_contract, bytecode_checked_at: yesterday(), is_changed_bytecode: unquote(flag))
      hash = sc.address_hash
      codes = [contract_code_info().bytecode, @replacement]
      Enum.each(if(unquote(flag), do: codes, else: Enum.reverse(codes)), &reply(hash, &1))
      assert :failed = CheckBytecodeMatchingOnDemand.check(hash)
      assert_received {:read, ^hash, first}
      assert_received {:read, ^hash, second}
      assert second - first >= 2_000
      assert Repo.reload!(sc).is_changed_bytecode == unquote(flag)
      assert Repo.reload!(sc).bytecode_checked_at == sc.bytecode_checked_at
      refute_received {:chain_event, :changed_bytecode, _, _}
    end
  end

  test "two retry rounds include a failed visitor claim and report unresolved addresses" do
    enable_sweep()
    first = insert(:contract_address, contract_code: @old).hash
    second = insert(:contract_address, contract_code: @old).hash
    reply(first, :error)
    assert :failed = CheckBytecodeMatchingOnDemand.check(first)
    reply(second, :error)
    reply(first, @old)
    reply(second, :error)
    reply(second, :error)

    log =
      CaptureLog.capture_log(fn ->
        pid = start_supervised!(ContractCodeSweep)
        ref = Process.monitor(pid)
        advance(pid, 3)
        meta = MigrationStatus.fetch("contract_code_sweep").meta
        assert meta["retry_queue"] == [to_string(first), to_string(second)]
        assert meta["resume_at"] > System.system_time(:millisecond) + 290_000
        age_attempts()
        advance(pid, 3)
        assert MigrationStatus.fetch("contract_code_sweep").meta["retry_queue"] == [to_string(second)]
        age_attempts()
        advance(pid, 1)
        release_step()
        send(pid, :next)
        assert_receive {:DOWN, ^ref, :process, ^pid, :normal}, 3_000
      end)

    assert log =~ "read=4 changed=0 failed=3 open=1 addresses=#{second}"
    assert MigrationStatus.fetch("contract_code_sweep").meta["open_failures"] == [to_string(second)]
  end

  defp advance(pid, count) do
    for _ <- 1..count do
      release_step()
      send(pid, :next)
      :sys.get_state(pid)
    end
  end

  defp release_step do
    {:ok, _} = MigrationStatus.update_meta("contract_code_sweep", %{"resume_at" => 0})
  end

  defp age_attempts do
    Repo.update_all(AddressContractCodeFetchAttempt, set: [updated_at: DateTime.add(DateTime.utc_now(), -301, :second)])
  end

  test "a stalled node keeps four readers and 32 waiting hashes, overflow can return" do
    addresses = for _ <- 1..200, do: insert(:contract_address, contract_code: @old)
    owner = self()

    stub(EthereumJSONRPC.Mox, :json_rpc, fn [
                                              %{id: id, method: "eth_getCode", params: [hash, "latest"]},
                                              %{id: height_id, method: "eth_blockNumber"}
                                            ],
                                            _ ->
      send(owner, {:reading, self(), hash})
      assert_receive :resume, 10_000
      {:ok, [%{id: height_id, result: "0xffff"}, %{id: id, result: @old}]}
    end)

    Enum.each(addresses, &CheckBytecodeMatchingOnDemand.trigger_check(nil, &1, nil))

    readers =
      for _ <- 1..4 do
        assert_receive {:reading, pid, _}, 3_000
        pid
      end

    state = :sys.get_state(CheckBytecodeMatchingOnDemand)
    assert map_size(state.active) == 4
    assert :queue.len(state.queue) == 32
    assert :ets.info(CheckBytecodeMatchingOnDemand, :size) == 36
    last = List.last(addresses)
    refute Repo.get(AddressContractCodeFetchAttempt, last.hash)
    Enum.each(readers, &send(&1, :resume))

    for _ <- 1..32 do
      assert_receive {:reading, pid, _}, 3_000
      send(pid, :resume)
    end

    drain()
    CheckBytecodeMatchingOnDemand.trigger_check(nil, last, nil)
    hash = to_string(last.hash)
    assert_receive {:reading, reader, ^hash}, 3_000
    send(reader, :resume)
    drain()
    assert Repo.aggregate(AddressContractCodeFetchAttempt, :count) == 37
  end

  defp yesterday, do: DateTime.add(DateTime.utc_now(), -86_401, :second)

  defp proxy(hash) do
    insert(:proxy_implementation,
      proxy_address_hash: hash,
      proxy_type: :eip1967,
      address_hashes: [insert(:address).hash],
      names: ["Storage"]
    )
  end

  defp visit(hash) do
    assert {:ok, _} = Address.find_contract_address(hash)
    drain()
  end

  defp drain(remaining \\ 1000)
  defp drain(0), do: flunk("checker still active")

  defp drain(remaining) do
    state = :sys.get_state(CheckBytecodeMatchingOnDemand)

    unless map_size(state.active) == 0 and :queue.is_empty(state.queue) do
      Process.sleep(10)
      drain(remaining - 1)
    end
  end

  defp reply(hash, result, callback \\ fn -> :ok end) do
    owner = self()
    hex = to_string(hash)

    expect(EthereumJSONRPC.Mox, :json_rpc, fn [
                                                %{id: id, method: "eth_getCode", params: [address, "latest"]},
                                                %{id: height_id, method: "eth_blockNumber"}
                                              ],
                                              _ ->
      assert to_string(address) == hex
      send(owner, {:read, hash, System.monotonic_time(:millisecond)})
      callback.()

      response =
        case result do
          :error -> %{id: id, error: %{code: -32_000, message: "unavailable"}}
          _ -> %{id: id, result: result}
        end

      {:ok, [%{id: height_id, result: "0xffff"}, response]}
    end)
  end
end
