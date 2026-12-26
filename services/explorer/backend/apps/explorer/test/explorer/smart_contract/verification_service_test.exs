defmodule Explorer.SmartContract.VerificationServiceTest do
  use Explorer.DataCase, async: false

  alias Ecto.Migration.Runner
  alias Explorer.Chain.Cache.Counters.{LastFetchedCounter, NewVerifiedContractsCount, VerifiedContractsCount}
  alias Explorer.Repo.Migrations.AddVerificationFailureReason
  alias Explorer.SmartContract.RustVerifierInterface
  alias Explorer.SmartContract.Solidity.Verifier

  def post(_url, _body, _headers, options) do
    send(self(), {:request, options})
    {:ok, %{status_code: 503, body: "upstream details"}}
  end

  test "connection is short while compiler responses have five minutes" do
    client = Application.fetch_env!(:explorer, :http_client)
    on_exit(fn -> Application.put_env(:explorer, :http_client, client) end)
    Application.put_env(:explorer, :http_client, __MODULE__)

    assert {:error, "Verification service unavailable. Please retry later."} =
             RustVerifierInterface.http_post_request("", %{})

    assert_received {:request, options}
    assert options[:timeout] == 3_000
    assert options[:recv_timeout] == 300_000
  end

  test "invalid replies identify the service and preserve genuine verification failures" do
    for body <- ["{\"status\":", "null", ~s({"unexpected":true}), ~s({"status":"SUCCESS","source":{}})] do
      assert {:error, "Verification service returned an invalid response. Please retry later."} =
               RustVerifierInterface.process_verifier_response(body, [])
    end

    assert {:error, "No matching contract"} =
             RustVerifierInterface.process_verifier_response(
               ~s({"status":"FAILURE","message":"No matching contract"}),
               []
             )
  end

  test "failure columns are reversible and each direction bounds lock waits" do
    Code.require_file("../../../priv/repo/migrations/20261225000001_add_verification_failure_reason.exs", __DIR__)

    tables = ~w(smart_contract_verification_statuses proxy_smart_contract_verification_statuses)

    for table <- tables do
      Repo.query!("CREATE TEMP TABLE #{table} (uid text)")
      Repo.query!("INSERT INTO #{table} VALUES ('existing')")
    end

    for direction <- [:up, :down, :up] do
      Repo.query!("SET LOCAL lock_timeout = '0'")

      Runner.run(Repo, Repo.config(), 20_261_225_000_001, AddVerificationFailureReason, :forward, direction, direction,
        prefix: "pg_temp",
        log: false
      )

      assert Repo.query!("SHOW lock_timeout").rows == [["1s"]]
      expected = if direction == :up, do: [["existing", nil]], else: [["existing"]]

      for table <- tables do
        assert Repo.query!("SELECT * FROM pg_temp.#{table}", [], prepare: :unnamed).rows == expected
      end
    end
  end

  test "verification counters return their cached totals" do
    for {counter, key} <- [
          {VerifiedContractsCount, "verified_contracts_count"},
          {NewVerifiedContractsCount, "new_verified_contracts_count"}
        ] do
      value = Decimal.new(123_456)
      assert {:ok, _} = LastFetchedCounter.upsert(%{counter_type: key, value: value})
      assert Decimal.equal?(counter.fetch([]), value)
    end
  end

  test "library declarations ignore comments and strings and require unambiguous names" do
    addr = "0x0000000000000000000000000000000000000001"
    files = %{"A.sol" => "library Lib {}", "B.sol" => "library Lib {}"}
    params = %{"external_libraries" => %{"Lib" => addr}}
    assert {:error, reason} = Verifier.build_standard_json_input(files, params)
    assert reason =~ "Multiple sources"

    commented_files =
      Map.put(files, "B.sol", ~S[/* library Lib {} */ contract B { string constant t = "library Lib {}"; }])

    for libs <- [%{"Lib" => addr}, %{"A.sol:Lib" => addr}, %{"A.sol" => %{"Lib" => addr}}] do
      assert {:ok, input} = Verifier.build_standard_json_input(commented_files, %{"external_libraries" => libs})
      assert Jason.decode!(input)["settings"]["libraries"] == %{"A.sol" => %{"Lib" => addr}}
    end
  end
end
