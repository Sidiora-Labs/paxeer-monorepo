defmodule Explorer.SmartContract.SiblingVerificationTest do
  use Explorer.DataCase, async: false

  alias Ecto.Changeset
  alias Explorer.Chain.{Address, Import, SmartContract}
  alias Explorer.Chain.Cache.Counters.VerifiedContractsCount
  alias Explorer.HttpClient.Tesla, as: Client
  alias Explorer.SmartContract.{RustVerifierInterfaceBehaviour, SiblingVerification}
  alias Explorer.SmartContract.SiblingVerification.{Catalog, Key}
  alias Explorer.SmartContract.Solidity.Publisher
  alias Plug.Conn

  @fixture Jason.decode!(File.read!(Path.expand("../../support/fixture/sibling_contract.json", __DIR__)))
  @input @fixture["input"]
  @version @fixture["version"]
  @instances @fixture["instances"]

  setup do
    bypass = Bypass.open()
    old_tesla_adapter = Application.fetch_env!(:tesla, :adapter)
    configure(:http_client, Client)
    Application.put_env(:tesla, :adapter, Tesla.Adapter.Mint)

    on_exit(fn ->
      Application.put_env(:tesla, :adapter, old_tesla_adapter)
    end)

    configure(RustVerifierInterfaceBehaviour,
      enabled: true,
      type: "sc_verifier",
      service_url: "http://127.0.0.1:#{bypass.port}"
    )

    configure(SiblingVerification, enabled: true, page_size: 25, sweep_pause: 5, retry_interval: 100)
    %{bypass: bypass}
  end

  test "publishes both deployments with their own arguments and normal verification records", %{bypass: bypass} do
    [a, b, c] = Enum.map(0..2, &deploy/1)
    verify_first(a)
    refute SmartContract.get_verified_bytecode_twin_contract(b)
    refute SmartContract.get_verified_bytecode_twin_contract(c)
    verifier(bypass)
    start_supervised!(SiblingVerification)
    assert_receive {:request, 1}, 5000
    assert_receive {:request, 2}, 5000
    :sys.get_state(SiblingVerification)
    assert contract(c)

    for {address, n} <- [{b, 1}, {c, 2}] do
      assert Repo.get!(Address, address.hash).verified
      sc = contract(address)
      assert sc.name == "Pair"
      assert sc.compiler_version == @version
      assert sc.compiler_settings == @input["settings"]
      assert sc.contract_source_code == @input["sources"]["Pair.sol"]["content"]
      assert sc.constructor_arguments == instance(n)["args"]
      assert sc.abi == @fixture["abi"]
      refute sc.partially_verified
      refute sc.verified_via_sourcify
      refute sc.verified_via_verifier_alliance
      refute sc.verified_via_eth_bytecode_db
    end

    assert Enum.sort(Enum.map(SmartContract.verified_contract_addresses(), & &1.hash)) ==
             Enum.sort([a.hash, b.hash, c.hash])

    VerifiedContractsCount.consolidate()
    assert Decimal.equal?(VerifiedContractsCount.fetch([]), 3)
    refute_received {:request, _}
  end

  test "a source flagged for changed bytecode disappears without refreshing the catalog" do
    source = deploy(0)
    verify_first(source)
    Catalog.refresh_hash(source.hash)
    target = Catalog.refresh_hash(deploy(1).hash)
    assert [{hash, _}] = Catalog.candidates(target)
    assert hash == source.hash

    source |> contract() |> Changeset.change(is_changed_bytecode: true) |> Repo.update!()
    assert Catalog.candidates(target) == []
  end

  test "three failed sources leave room for the next distinct source" do
    for n <- 1..4 do
      source = deploy(0)
      verify_first(source)

      source
      |> contract()
      |> Changeset.change(contract_source_code: "contract Pair#{n} {}")
      |> Repo.update!()

      Catalog.refresh_hash(source.hash)
    end

    target = Catalog.refresh_hash(deploy(1).hash)
    assert [_, _, _, remaining] = ordered = Repo.all(Catalog.candidate_query(target))
    assert Catalog.candidates(target) == Enum.take(ordered, 3)

    for {_, id} <- Enum.take(ordered, 3), do: Catalog.remember(target.address_hash, id)
    assert Catalog.candidates(target) == [remaining]
  end

  test "a changed instruction with identical trailer is rejected once across sweeps", %{bypass: bypass} do
    verify_first(deploy(0))
    <<"0x60", rest::binary>> = instance(1)["runtime"]
    target = insert(:address, contract_code: "0x61" <> rest)
    verifier(bypass)
    worker = start_supervised!(SiblingVerification, restart: :temporary)
    assert_receive {:request, nil}, 5000
    GenServer.stop(worker)
    assert failures() == 1
    start_supervised!(SiblingVerification, id: :restarted)
    SiblingVerification.enqueue(target.hash)
    refute_receive {:request, _}, 300
    refute contract(target)
    assert Catalog.candidates(Repo.get!(Key, target.hash)) == []
  end

  test "a 502 retries later without starving the next address or recording a mismatch", %{bypass: bypass} do
    verify_first(deploy(0))
    b = deploy(1)
    c = deploy(2)
    attempts = :atomics.new(1, [])

    verifier(bypass, fn
      1 -> if :atomics.add_get(attempts, 1, 1) == 1, do: 502, else: 200
      2 -> 200
    end)

    start_supervised!(SiblingVerification)
    assert_receive {:request, 1}, 5000
    assert_receive {:request, next}, 5000
    assert next == 2
    assert failures() == 0
    refute contract(b)
    assert_receive {:request, 1}, 5000
    :sys.get_state(SiblingVerification)
    assert contract(b)
    assert contract(c)
    assert failures() == 0
  end

  test "one-byte addresses stay outside the catalog and candidate search uses its index", %{bypass: bypass} do
    Repo.query!("""
    INSERT INTO addresses (hash,contract_code,inserted_at,updated_at)
    SELECT decode(lpad(to_hex(i),40,'0'),'hex'),decode('00','hex'),now(),now()
    FROM generate_series(10001,20000) i
    """)

    verifier(bypass)
    start_supervised!(SiblingVerification)
    eventually(fn -> Repo.exists?(from(p in "contract_sibling_progress", where: is_nil(p.last_hash))) end)
    assert Repo.aggregate(Key, :count) == 0
    refute_receive {:request, _}, 100

    # Give the planner enough distinct buckets for a selective lookup.
    Repo.query!("""
    INSERT INTO contract_siblings (address_hash,metadata_key,code_length,source_id)
    SELECT decode(lpad(to_hex(i),40,'0'),'hex'),int4send(i),100,int4send(i)
    FROM generate_series(20001,30000) i
    """)

    Repo.query!("ANALYZE contract_siblings")
    query = Catalog.candidate_query(%Key{address_hash: address_hash(), metadata_key: <<25000::32>>, code_length: 100})
    assert Repo.explain(:all, query) =~ "contract_siblings_metadata_key_code_length_index"
  end

  test "minimal proxies and an existing user publication are untouched", %{bypass: bypass} do
    verify_first(deploy(0))
    user = deploy(1)
    publish(user, 1)
    original = contract(user)

    proxy =
      insert(:address,
        contract_code: "0x363d3d373d3d3d363d73" <> String.duplicate("11", 20) <> "5af43d82803e903d91602b57fd5bf3"
      )

    verifier(bypass)
    start_supervised!(SiblingVerification)
    eventually(fn -> Repo.get(Key, user.hash) end)
    refute_receive {:request, _}, 200
    refute Repo.get(Key, proxy.hash)
    refute contract(proxy)
    assert contract(user) == original
  end

  test "changed source bytecode is excluded from sibling candidates" do
    source = deploy(0)
    verify_first(source)
    Catalog.refresh_hash(source.hash)
    key = Catalog.refresh_hash(deploy(1).hash)
    assert [{_, _}] = Catalog.candidates(key)

    Repo.update_all(from(sc in SmartContract, where: sc.address_hash == ^source.hash),
      set: [is_changed_bytecode: true]
    )

    assert Catalog.candidates(key) == []
  end

  test "failed sources are skipped before the candidate limit" do
    for n <- 0..3 do
      address = deploy(0)
      source = update_in(answer(0), ["sourceFiles", "Pair.sol"], &(&1 <> "\n// #{n}"))

      assert {:ok, _} =
               Publisher.process_rust_verifier_response(source, address.hash, %{}, true, true)

      Catalog.refresh_hash(address.hash)
    end

    target = deploy(1)
    key = Catalog.refresh_hash(target.hash)
    [first | _] = Catalog.candidates(key)
    Catalog.remember(target.hash, elem(first, 1))

    candidates = Catalog.candidates(key)
    assert length(candidates) == 3
    refute first in candidates
  end

  test "a restart resumes a partial fill and a partial sweep without republishing", %{bypass: bypass} do
    verify_first(deploy(0))
    b = deploy(1)
    c = deploy(2)
    verifier(bypass)
    assert :more = Catalog.refresh_page(1)
    assert Repo.aggregate(Key, :count) == 1

    Application.put_env(:explorer, SiblingVerification,
      enabled: true,
      page_size: 1,
      sweep_pause: 300,
      retry_interval: 100
    )

    worker = start_supervised!(SiblingVerification, restart: :temporary)
    assert_receive {:request, 1}, 5000
    # Finish the current callback before releasing the shared sandbox connection.
    GenServer.stop(worker)
    assert contract(b)
    refute contract(c)
    start_supervised!(SiblingVerification, id: :restarted)
    assert_receive {:request, 2}, 5000
    :sys.get_state(SiblingVerification)
    assert contract(c)
    refute_receive {:request, _}, 400
  end

  test "a new verification wakes an idle worker and an import wakes it again", %{bypass: bypass} do
    a = deploy(0)
    b = deploy(1)
    verifier(bypass)
    start_supervised!(SiblingVerification)
    eventually(fn -> Repo.get(Key, b.hash) end)
    verify_first(a)
    assert_receive {:request, 1}, 5000
    :sys.get_state(SiblingVerification)
    assert contract(b)
    c = insert(:address)
    creation(c, 2)
    assert {:ok, _} = Import.all(%{addresses: %{params: [%{hash: c.hash, contract_code: instance(2)["runtime"]}]}})
    assert_receive {:request, 2}, 5000
    :sys.get_state(SiblingVerification)
    assert contract(c)
  end

  test "two workers share one compiler slot and publish once", %{bypass: bypass} do
    verify_first(deploy(0))
    b = deploy(1)
    first = hold_verifier(bypass)
    assert_receive {:waiting, one}, 5000
    {:ok, second} = GenServer.start_link(SiblingVerification, [])
    refute_receive {:waiting, _}, 350
    send(one, :release)
    refute_receive {:waiting, _}, 250
    :sys.get_state(first)
    :sys.get_state(second)
    GenServer.stop(second)
    assert contract(b)
    assert Repo.aggregate(SmartContract, :count) == 2
    assert Repo.get!(Address, b.hash).verified
  end

  test "matching creation input does not excuse a changed runtime instruction", %{bypass: bypass} do
    verify_first(deploy(0))
    <<"0x60", rest::binary>> = instance(1)["runtime"]
    target = insert(:address, contract_code: "0x61" <> rest)
    creation(target, 1)
    verifier(bypass)
    assert_remembered(target)
  end

  test "inconsistent copies of one immutable are remembered", %{bypass: bypass} do
    verify_first(deploy(0))
    <<prefix::binary-size(2 + 109 * 2), _::binary-size(2), rest::binary>> = instance(1)["runtime"]
    target = insert(:address, contract_code: prefix <> "ff" <> rest)
    creation(target, 1)
    verifier(bypass)
    assert_remembered(target)
  end

  for {reason, artifacts} <- [
        outside: %{"1" => [%{start: 10_000, length: 32}]},
        negative: %{"1" => [%{start: -32, length: 32}]},
        overlap: %{"1" => [%{start: 109, length: 20}], "2" => [%{start: 119, length: 22}]},
        empty: %{"1" => []},
        malformed: %{"1" => ["bad"]},
        zero_length: %{"1" => [%{start: 109, length: 0}]},
        not_a_map: false
      ] do
    test "remembers invalid immutable references: #{reason}", %{bypass: bypass} do
      # Even zero bytes in both ranges must not hide an overlap.
      result = success(1)
      runtime = hd(result["extraData"]["localDeployedBytecodeParts"])["data"]
      refs = unquote(Macro.escape(artifacts))
      invalid = put_in(result, ["source", "deployedBytecodeArtifacts"], Jason.encode!(%{immutableReferences: refs}))
      reject_answer(bypass, runtime, invalid)
    end
  end

  for {reason, path, value} <- [
        {:artifacts, ["source", "deployedBytecodeArtifacts"], "[]"},
        {:parts, ["extraData", "localDeployedBytecodeParts"], [%{"data" => "0x0"}, %{}]},
        {:envelope, ["extraData"], false},
        {:settings, ["source", "compilerSettings"], "[]"},
        {:abi, ["source", "abi"], "{"},
        {:missing_name, ["source", "contractName"], ""},
        {:match, ["source", "matchType"], "UNKNOWN"}
      ] do
    test "remembers malformed verifier data: #{reason}", %{bypass: bypass} do
      result = success(1)
      runtime = hd(result["extraData"]["localDeployedBytecodeParts"])["data"]
      reject_answer(bypass, runtime, put_in(result, unquote(path), unquote(Macro.escape(value))))
    end
  end

  test "a bad request is terminal", %{bypass: bypass} do
    verify_first(deploy(0))
    target = deploy(1)
    verifier(bypass, fn _ -> 400 end)
    assert_remembered(target)
  end

  test "a runtime-only answer must still match the compiled bytes", %{bypass: bypass} do
    verify_first(deploy(0))
    <<"0x60", rest::binary>> = instance(1)["runtime"]
    target = insert(:address, contract_code: "0x61" <> rest)
    respond(bypass, success(1))
    assert_remembered(target)
  end

  test "only the library's own address can replace the leading placeholder", %{bypass: bypass} do
    tail = "3014" <> String.duplicate("60", 32) <> "a164736f6c6363616263000a"
    template = "0x73" <> String.duplicate("00", 20) <> tail
    library = fn hash -> "0x73" <> Base.encode16(hash.bytes) <> tail end
    seed = address_hash()
    verify_first(insert(:address, hash: seed, contract_code: library.(seed)))
    hash = address_hash()
    target = insert(:address, hash: hash, contract_code: library.(hash))
    wrong = insert(:address, contract_code: library.(seed))
    creation(target, 1)
    creation(wrong, 1)

    result =
      1
      |> success()
      |> put_in(["source", "deployedBytecodeArtifacts"], "{}")
      |> put_in(["extraData", "localDeployedBytecodeParts"], [%{"data" => template}])

    respond(bypass, result)
    start_supervised!(SiblingVerification)
    assert_receive {:request, 1}, 5000
    assert_receive {:request, 1}, 5000
    :sys.get_state(SiblingVerification)
    assert contract(target)
    refute contract(wrong)
    assert failures() == 1
  end

  test "a claim before indexing initializes the cursor and an expired owner cannot release its successor" do
    assert :held =
             Catalog.with_compiler_slot(fn ->
               assert [[<<>>]] = Repo.query!("SELECT last_hash FROM contract_sibling_progress WHERE id = 1").rows
               assert :busy = Catalog.with_compiler_slot(fn -> flunk("concurrent compiler") end)

               Repo.query!(
                 "UPDATE contract_sibling_progress SET proof_until = now() - interval '1 second' WHERE id = 1"
               )

               assert :reclaimed = Catalog.with_compiler_slot(fn -> :reclaimed end)

               Repo.query!(
                 "UPDATE contract_sibling_progress SET proof_until = now() + interval '1 minute' WHERE id = 1"
               )

               :held
             end)

    assert :busy = Catalog.with_compiler_slot(fn -> flunk("stale release") end)
  end

  test "a busy compiler keeps the queue intact until a single wakeup", %{bypass: bypass} do
    verify_first(deploy(0))
    b = deploy(1)
    c = deploy(2)
    verifier(bypass)
    Catalog.refresh_page(25)

    Catalog.with_compiler_slot(fn ->
      worker = start_supervised!(SiblingVerification)
      eventually(fn -> MapSet.size(:sys.get_state(worker).pending) == 2 end)
      refute_receive {:request, _}, 250
      assert :queue.len(:sys.get_state(worker).queue) == 2
    end)

    assert_receive {:request, 1}, 6500
    assert_receive {:request, 2}, 5000
    :sys.get_state(SiblingVerification)
    assert contract(b) && contract(c)
  end

  for side <- [:target, :source] do
    test "a manual publication on the #{side} serializes with sibling publication", %{bypass: bypass} do
      alias Ecto.Adapters.SQL.Sandbox
      alias Explorer.SmartContract.SiblingVerification.Source

      # Both connections must see the two addresses before either writer starts.
      Sandbox.mode(Repo, :manual)

      Sandbox.unboxed_run(Repo, fn ->
        seed = insert(:address, contract_code: instance(0)["runtime"])
        target = insert(:address, contract_code: instance(1)["runtime"])
        hashes = [seed.hash, target.hash]

        on_exit(fn ->
          Sandbox.unboxed_run(Repo, fn ->
            Repo.delete_all(from(n in Address.Name, where: n.address_hash in ^hashes))
            Repo.delete_all(from(s in SmartContract, where: s.address_hash in ^hashes))
            Repo.delete_all(from(a in Address, where: a.hash in ^hashes))
          end)
        end)

        initial = Map.put(answer(0), "abi", "[]")
        assert {:ok, _} = Publisher.process_rust_verifier_response(initial, seed.hash, %{}, true, true)
        source = Repo.preload(contract(seed), :smart_contract_additional_sources)
        respond(bypass, put_in(success(1), ["source", "abi"], "[]"))
        parent = self()
        address = if unquote(side) == :target, do: target, else: seed
        manual = put_in(initial, ["sourceFiles", "Pair.sol"], "// updated source")

        assert {:ok, proof} =
                 Repo.transaction(fn ->
                   assert {:ok, _} = Publisher.process_rust_verifier_response(manual, address.hash, %{}, true, true)

                   proof =
                     Task.async(fn ->
                       Sandbox.unboxed_run(Repo, fn ->
                         [[pid]] = Repo.query!("SELECT pg_backend_pid()").rows
                         send(parent, {:backend, pid})
                         Source.prove(target, source, {nil, instance(1)["runtime"], %{}})
                       end)
                     end)

                   assert_receive {:backend, pid}, 5000
                   assert_receive {:request, 1}, 5000

                   eventually(fn ->
                     Repo.query!("SELECT pg_backend_pid() = ANY(pg_blocking_pids($1))", [pid]).rows == [[true]]
                   end)

                   proof
                 end)

        assert {:ok, nil} = Task.await(proof)
        assert contract(address).contract_source_code == "// updated source"
        if unquote(side) == :source, do: refute(contract(target))
      end)
    end
  end

  defp reject_answer(bypass, runtime, result) do
    verify_first(deploy(0))
    target = insert(:address, contract_code: runtime)
    creation(target, 1)
    respond(bypass, result)
    assert_remembered(target)
  end

  for status <- [200, 401, 403, 404] do
    test "retries HTTP #{status} with a non-JSON body without remembering a mismatch", %{bypass: bypass} do
      verify_first(deploy(0))
      target = deploy(1)
      respond(bypass, unquote(status), "service error")
      worker = start_supervised!(SiblingVerification)
      assert_receive {:request, 1}, 5000
      assert MapSet.member?(:sys.get_state(worker).pending, target.hash)
      assert failures() == 0
      assert_receive {:request, 1}, 5000
      refute contract(target)
    end
  end

  for status <- [400, 413, 422] do
    test "remembers HTTP #{status} even without a JSON body", %{bypass: bypass} do
      verify_first(deploy(0))
      target = deploy(1)
      respond(bypass, unquote(status), "invalid input")
      assert_remembered(target)
    end
  end

  defp respond(bypass, result), do: respond(bypass, 200, Jason.encode!(result))

  defp respond(bypass, status, body) do
    parent = self()

    Bypass.stub(bypass, "POST", "/api/v2/verifier/solidity/sources%3Averify-standard-json", fn conn ->
      send(parent, {:request, 1})
      Conn.resp(conn, status, body)
    end)
  end

  defp assert_remembered(target) do
    worker = start_supervised!(SiblingVerification)
    assert_receive {:request, 1}, 5000
    assert :sys.get_state(worker).pending == MapSet.new()
    refute contract(target)
    assert failures() == 1
    assert Catalog.candidates(Repo.get!(Key, target.hash)) == []
  end

  test "a source flagged while compiling cannot publish", %{bypass: bypass} do
    source = deploy(0)
    verify_first(source)
    target = deploy(1)
    hold_verifier(bypass)
    assert_receive {:waiting, request}, 5000
    Repo.update_all(from(s in SmartContract, where: s.address_hash == ^source.hash), set: [is_changed_bytecode: true])
    send(request, :release)
    :sys.get_state(SiblingVerification)
    refute contract(target)
  end

  test "a user publication during compilation survives intact", %{bypass: bypass} do
    verify_first(deploy(0))
    target = deploy(1)
    hold_verifier(bypass)
    assert_receive {:waiting, request}, 5000
    manual = put_in(answer(1), ["sourceFiles", "Extra.sol"], "// Additional file")

    assert {:ok, _} =
             Publisher.process_rust_verifier_response(manual, target.hash, %{"license_type" => :mit}, true, true)

    original = Repo.preload(contract(target), :smart_contract_additional_sources)
    assert [_] = original.smart_contract_additional_sources
    send(request, :release)
    :sys.get_state(SiblingVerification)
    assert Repo.preload(contract(target), :smart_contract_additional_sources) == original
  end

  defp hold_verifier(bypass) do
    parent = self()

    verifier(bypass, fn _ ->
      send(parent, {:waiting, self()})

      receive do
        :release -> 200
      after
        5000 -> 502
      end
    end)

    start_supervised!(SiblingVerification)
  end

  defp configure(key, value) do
    old = Application.fetch_env!(:explorer, key)
    Application.put_env(:explorer, key, value)
    on_exit(fn -> Application.put_env(:explorer, key, old) end)
  end

  defp instance(n), do: Enum.at(@instances, n)
  defp contract(a), do: Repo.one(SmartContract.get_by_address_hash_query(a.hash))
  defp failures, do: Repo.aggregate("contract_sibling_failures", :count)

  defp deploy(n) do
    address = insert(:address, contract_code: instance(n)["runtime"])
    creation(address, n)
    address
  end

  defp creation(address, n) do
    :transaction
    |> insert(input: @fixture["creation"] <> instance(n)["args"], to_address: nil)
    |> with_block(status: :ok)
    |> with_contract_creation(address)
  end

  defp verify_first(a), do: publish(a, 0)

  defp publish(a, n) do
    assert {:ok, _} = Publisher.process_rust_verifier_response(answer(n), a.hash, %{}, true, true)
  end

  defp answer(n) do
    %{
      "abi" => Jason.encode!(@fixture["abi"]),
      "compilerVersion" => @version,
      "constructorArguments" => instance(n)["args"],
      "contractName" => "Pair",
      "fileName" => "Pair.sol",
      "sourceFiles" => %{"Pair.sol" => @input["sources"]["Pair.sol"]["content"]},
      "compilerSettings" => Jason.encode!(@input["settings"]),
      "matchType" => "FULL"
    }
  end

  defp verifier(bypass, status \\ fn _ -> 200 end) do
    parent = self()

    Bypass.stub(bypass, "POST", "/api/v2/verifier/solidity/sources%3Averify-standard-json", fn conn ->
      {:ok, body, conn} = Conn.read_body(conn)
      request = Jason.decode!(body)
      assert request["compilerVersion"] == @version
      assert Jason.decode!(request["input"]) == @input
      n = Enum.find_index(@instances, &(@fixture["creation"] <> &1["args"] == request["bytecode"]))
      send(parent, {:request, n})

      result =
        if n do
          input = @fixture["creation"] <> instance(n)["args"]
          assert request["bytecodeType"] == "CREATION_INPUT"
          assert request["bytecode"] == input
          assert request["metadata"]["creationCode"] == input
          success(n)
        else
          %{"status" => "FAILURE", "message" => "No matching contract"}
        end

      Conn.resp(conn, status.(n), Jason.encode!(result))
    end)
  end

  defp success(n) do
    # The creation input ends in the compiled runtime before immutable substitution.
    size = byte_size(instance(n)["runtime"]) - 2
    runtime = "0x" <> binary_part(@fixture["creation"], byte_size(@fixture["creation"]) - size, size)

    refs = %{
      "3" => [%{start: 109, length: 32}, %{start: 230, length: 32}],
      "5" => [%{start: 158, length: 32}, %{start: 197, length: 32}]
    }

    %{
      "status" => "SUCCESS",
      "source" => Map.put(answer(n), "deployedBytecodeArtifacts", Jason.encode!(%{immutableReferences: refs})),
      "extraData" => %{"localDeployedBytecodeParts" => [%{"data" => runtime}]}
    }
  end

  defp eventually(check, attempts \\ 500)
  defp eventually(check, 0), do: assert(check.())

  defp eventually(check, attempts) do
    unless check.() do
      Process.sleep(10)
      eventually(check, attempts - 1)
    end
  end
end
