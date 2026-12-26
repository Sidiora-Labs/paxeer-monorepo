defmodule BlockScoutWeb.API.V2.VerificationServiceTest do
  use BlockScoutWeb.ConnCase, async: false

  alias Explorer.Chain.SmartContract.VerificationStatus
  alias Explorer.SmartContract.RustVerifierInterfaceBehaviour
  alias Plug.Conn

  @health "/api/v2/smart-contracts/verification/health"

  setup do
    for {app, key} <- [
          {:explorer, RustVerifierInterfaceBehaviour},
          {:tesla, :adapter},
          {:block_scout_web, :webapp_url},
          {:block_scout_web, :checksum_address_hashes}
        ] do
      original = Application.get_env(app, key)
      on_exit(fn -> Application.put_env(app, key, original) end)
    end

    Application.put_env(:tesla, :adapter, Tesla.Adapter.Mint)
    Application.put_env(:block_scout_web, :checksum_address_hashes, false)
    Application.put_env(:block_scout_web, :webapp_url, "https://frontend.invalid")
    :ok
  end

  test "only valid HTML addresses redirect and the target uses the parsed hash", %{conn: conn} do
    id = "0x" <> String.duplicate("AB", 20)

    assert redirected_to(get(conn, "/address/" <> id)) ==
             "https://frontend.invalid/address/" <> String.downcase(id)

    assert get(conn, "/address/invalid").status == 422
    assert get(conn, "/address/" <> id <> "a").status == 422
    assert get(conn, "/address/" <> String.duplicate("aB", 20)).status == 422

    address = insert(:address)

    assert %{"items" => _} =
             conn |> get("/address/#{address.hash}?type=JSON") |> json_response(200)
  end

  test "same host and missing frontend preserve the existing address page", %{conn: conn} do
    address = insert(:address)

    for origin <- [nil, "https://#{conn.host}"] do
      Application.put_env(:block_scout_web, :webapp_url, origin)
      assert html_response(get(conn, "/address/#{address.hash}"), 200)
    end
  end

  test "health coalesces concurrent requests and caches failures without returning the endpoint",
       %{conn: conn} do
    bypass = Bypass.open()
    owner = self()

    Application.put_env(:explorer, RustVerifierInterfaceBehaviour,
      enabled: true,
      service_url: "http://127.0.0.1:#{bypass.port}"
    )

    Bypass.expect(bypass, "GET", "/health", fn request ->
      send(owner, {:probe, System.monotonic_time(:millisecond)})
      Process.sleep(80)
      Conn.resp(request, 503, "internal endpoint")
    end)

    results =
      1..12
      |> Task.async_stream(fn _ -> conn |> get(@health) |> json_response(200) end,
        max_concurrency: 12,
        timeout: 20_000
      )
      |> Enum.to_list()

    assert Enum.uniq(results) == [
             {:ok, %{"provider" => "configured_verifier", "status" => "unreachable"}}
           ]

    assert_received {:probe, first_probe}
    refute_received {:probe, _}

    # The cache lifetime starts after the probe returns.
    expired_by = System.monotonic_time(:millisecond) + 11_000
    Process.sleep(max(first_probe + 9_000 - System.monotonic_time(:millisecond), 0))
    assert get(conn, @health).status == 200
    refute_received {:probe, _}

    Process.sleep(max(expired_by - System.monotonic_time(:millisecond), 0))
    assert get(conn, @health).status == 200
    assert_receive {:probe, second_probe}, 3_000
    assert second_probe - first_probe >= 10_000
  end

  test "status polling reports the stored error and keeps the pending and pass responses", %{
    conn: conn
  } do
    address = insert(:contract_address)
    uid = VerificationStatus.generate_uid(to_string(address.hash))
    path = "/api?module=contract&action=checkverifystatus&guid=#{uid}"
    {:ok, _} = VerificationStatus.insert_status(uid, :pending, to_string(address.hash))
    assert %{"result" => "Pending in queue"} = json_response(get(conn, path), 200)
    {:ok, _} = VerificationStatus.update_status(uid, :fail, "Bytecode mismatch")

    assert %{
             "result" => "Fail - Unable to verify: Bytecode mismatch",
             "status" => "0",
             "message" => "NOTOK"
           } =
             json_response(get(conn, path), 200)

    {:ok, _} = VerificationStatus.update_status(uid, :pass)
    assert %{"result" => "Pass - Verified"} = json_response(get(conn, path), 200)
  end
end
