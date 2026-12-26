defmodule Explorer.Chain.VerificationStatusTest do
  use ExUnit.Case, async: false

  import Ecto.Query

  alias Ecto.Adapters.SQL.Sandbox
  alias Explorer.{Factory, Repo}
  alias Explorer.Chain.{Address, SmartContract}
  alias Explorer.Chain.SmartContract.VerificationStatus
  alias Explorer.Chain.SmartContract.Proxy.VerificationStatus, as: ProxyStatus
  alias Explorer.SmartContract.RustVerifierInterfaceBehaviour
  alias Explorer.SmartContract.Solidity.PublisherWorker
  alias Que.{Job, Persistence}

  setup context do
    # An earlier shared owner leaves the pool in manual mode; these tests commit for real.
    Sandbox.mode(Repo, :auto)
    refute Repo.in_transaction?()

    hash =
      if context[:proxy] do
        Factory.insert(:smart_contract).address_hash
      else
        Factory.insert(:contract_address).hash
      end

    on_exit(fn ->
      Repo.delete_all(from(s in VerificationStatus, where: s.contract_address_hash == ^hash))
      Repo.delete_all(from(c in SmartContract, where: c.address_hash == ^hash))
      Repo.delete_all(from(n in Address.Name, where: n.address_hash == ^hash))
      Repo.delete_all(from(a in Address, where: a.hash == ^hash))
    end)

    address = to_string(hash)
    %{address: address, uid: VerificationStatus.generate_uid(address)}
  end

  describe "API verification without a transaction" do
    setup do
      bypass = Bypass.open()
      verifier = Application.fetch_env!(:explorer, RustVerifierInterfaceBehaviour)
      adapter = Application.fetch_env!(:tesla, :adapter)

      on_exit(fn ->
        Application.put_env(:explorer, RustVerifierInterfaceBehaviour, verifier)
        Application.put_env(:tesla, :adapter, adapter)
      end)

      Application.put_env(:tesla, :adapter, Tesla.Adapter.Mint)

      Application.put_env(:explorer, RustVerifierInterfaceBehaviour,
        enabled: true,
        service_url: "http://127.0.0.1:#{bypass.port}"
      )

      %{bypass: bypass}
    end

    for {format, endpoint} <- [{"json_api", "standard-json"}, {"flattened_api", "multi-part"}],
        outcome <- [:pass, :fail] do
      test "#{format} goes from pending to #{outcome}", %{address: address, uid: uid, bypass: bypass} do
        info = Factory.contract_code_info()
        path = "/api/v2/verifier/solidity/sources%3Averify-" <> unquote(endpoint)

        Bypass.expect_once(bypass, "POST", path, fn conn ->
          assert VerificationStatus.fetch_status(uid) == :pending
          Plug.Conn.resp(conn, 200, Jason.encode!(response(unquote(outcome), info)))
        end)

        params = %{
          "address_hash" => address,
          "compiler_version" => info.version,
          "name" => info.name,
          "optimization" => false,
          "contract_source_code" => info.source_code
        }

        input =
          if unquote(format) == "json_api" do
            Jason.encode!(%{language: "Solidity", sources: %{"SimpleStorage.sol" => %{content: info.source_code}}})
          else
            %{}
          end

        assert {:ok, _} = PublisherWorker.perform({unquote(format), params, input, uid})
        assert VerificationStatus.fetch_status(uid) == unquote(outcome)

        if unquote(outcome) == :fail do
          assert VerificationStatus.fetch_status(uid, true) == {:fail, "Bytecode mismatch"}
        end

        assert Repo.exists?(from(c in SmartContract, where: c.address_hash == ^address)) == (unquote(outcome) == :pass)
      end
    end
  end

  test "a duplicate raises without aborting the transaction", %{address: address, uid: uid} do
    other = VerificationStatus.generate_uid(address)

    assert {:ok, _} =
             Repo.transaction(fn ->
               assert {:ok, _} = VerificationStatus.insert_status(uid, :pending, address)
               assert_raise Ecto.InvalidChangesetError, fn -> VerificationStatus.insert_status(uid, :fail, address) end
               assert {:ok, _} = VerificationStatus.insert_status(other, :pass, address)
             end)

    assert VerificationStatus.fetch_status(uid) == :pending
    assert VerificationStatus.fetch_status(other) == :pass
  end

  @tag :proxy
  test "a proxy duplicate returns an error without aborting the transaction", %{address: address, uid: uid} do
    other = VerificationStatus.generate_uid(address)

    assert {:ok, _} =
             Repo.transaction(fn ->
               assert_proxy_duplicate(uid, address)
               assert {:ok, _} = ProxyStatus.insert_status(other, :pass, address)
             end)

    assert ProxyStatus.fetch_status(uid).status == :pending
    assert ProxyStatus.fetch_status(other).status == :pass
  end

  @tag :proxy
  test "a proxy duplicate returns an error outside a transaction", %{address: address, uid: uid} do
    assert_proxy_duplicate(uid, address)
    assert ProxyStatus.fetch_status(uid).status == :pending
  end

  test "a failed job stops polling with or without a pending row", %{address: address, uid: uid} do
    job = Persistence.insert(Job.new(PublisherWorker, {"json_api", %{}, "{}", uid}))
    on_exit(fn -> Persistence.destroy(job.id) end)
    assert VerificationStatus.fetch_status(uid) == :pending

    Persistence.update(%{job | status: :failed})
    assert VerificationStatus.fetch_status(uid) == :fail
    assert {:ok, _} = VerificationStatus.insert_status(uid, :pending, address)
    assert VerificationStatus.fetch_status(uid) == :fail
    assert {:ok, _} = VerificationStatus.update_status(uid, :pass)
    assert VerificationStatus.fetch_status(uid) == :pass
  end

  test "failed status preserves a readable reason and pass clears it", %{address: address, uid: uid} do
    assert {:ok, _} = VerificationStatus.insert_status(uid, :pending, address)
    assert {:ok, _} = VerificationStatus.update_status(uid, :fail, "compiler mismatch")
    assert VerificationStatus.fetch_status(uid, true) == {:fail, "compiler mismatch"}
    assert {:ok, _} = VerificationStatus.update_status(uid, :pass)
    assert VerificationStatus.fetch_status(uid, true) == :pass
  end

  test "queued and running attempts stay pending regardless of age", %{address: address, uid: uid} do
    job = Persistence.insert(Job.new(PublisherWorker, {"json_api", %{}, "{}", uid}))
    on_exit(fn -> Persistence.destroy(job.id) end)
    assert VerificationStatus.fetch_status(uid, true) == :pending
    Persistence.update(%{job | status: :started})
    assert VerificationStatus.fetch_status(uid, true) == :pending
    {:ok, _} = VerificationStatus.insert_status(uid, :pending, address)
    old = DateTime.add(DateTime.utc_now(), -3600, :second)
    Repo.update_all(from(s in VerificationStatus, where: s.uid == ^uid), set: [inserted_at: old, updated_at: old])
    assert VerificationStatus.fetch_status(uid, true) == :pending
  end

  @tag :proxy
  test "proxy attempts distinguish lookup errors from a missing implementation", %{address: address, uid: uid} do
    assert {:ok, _} = ProxyStatus.insert_status(uid, :pending, address)
    assert {:ok, _} = ProxyStatus.set_proxy_verification_result(:error, uid)
    assert ProxyStatus.fetch_status(uid).failure_reason =~ "lookup failed"
    assert {:ok, _} = ProxyStatus.set_proxy_verification_result(:empty, uid)
    assert ProxyStatus.fetch_status(uid).failure_reason =~ "not detected"
    assert {:ok, _} = ProxyStatus.update_status(uid, :pass)
    assert is_nil(ProxyStatus.fetch_status(uid).failure_reason)
  end

  defp assert_proxy_duplicate(uid, address) do
    assert {:ok, _} = ProxyStatus.insert_status(uid, :pending, address)
    assert {:error, %Ecto.Changeset{errors: [uid: {_, opts}]}} = ProxyStatus.insert_status(uid, :fail, address)
    assert opts[:constraint] == :unique
  end

  defp response(:fail, _), do: %{status: "FAILURE", message: "Bytecode mismatch"}

  defp response(:pass, info) do
    %{
      status: "SUCCESS",
      source: %{
        abi: "[]",
        compilerVersion: info.version,
        constructorArguments: nil,
        contractName: info.name,
        fileName: "SimpleStorage.sol",
        sourceFiles: %{"SimpleStorage.sol" => info.source_code},
        compilerSettings: "{}",
        matchType: "FULL"
      }
    }
  end
end
