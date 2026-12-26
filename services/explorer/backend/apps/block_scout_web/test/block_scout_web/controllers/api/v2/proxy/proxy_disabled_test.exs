defmodule BlockScoutWeb.API.V2.ProxyDisabledTest do
  use BlockScoutWeb.ConnCase

  alias Explorer.MicroserviceInterfaces.{AccountAbstraction, Metadata}
  alias Explorer.ThirdPartyIntegrations.{NovesFi, SolidityScan, UniversalProxy, Xname}

  defmodule NoRequests do
    import Phoenix.ConnTest, except: [get: 3]
    def get(_, _, _), do: raise("unexpected GET")
    def post(_, _, _, _), do: raise("unexpected POST")
    def request(_, _, _, _, _), do: raise("unexpected request")
  end

  defmodule Configured do
    import Phoenix.ConnTest, except: [get: 3]

    def get(url, headers, _opts) do
      send(self(), {:get, url, headers})
      {:ok, %{status_code: 200, body: ~s({"ok":true})}}
    end

    def request(:get, url, _, _, _), do: get(url, [], [])
  end

  setup do
    for key <- [:http_client, NovesFi, SolidityScan, Xname, UniversalProxy, Metadata, AccountAbstraction] do
      original = Application.get_env(:explorer, key)
      on_exit(fn -> Application.put_env(:explorer, key, original) end)
    end

    Application.put_env(:explorer, :http_client, NoRequests)
    Application.put_env(:explorer, NovesFi, service_url: "https://example.invalid")
    Application.put_env(:explorer, Xname, service_url: "https://example.invalid")
    Application.put_env(:explorer, SolidityScan, platform_id: "16")
    Application.put_env(:explorer, UniversalProxy, [])
    :ok
  end

  @prefix "/api/v2/proxy/3rdparty/"

  test "missing credentials return empty results without a lookup", %{conn: conn} do
    address = insert(:address)
    tx = insert(:transaction) |> with_block(status: :ok)

    assert get(conn, @prefix <> "noves-fi/transactions/#{tx.hash}") |> Phoenix.ConnTest.json_response(200) == nil

    assert %{"items" => [], "hasNextPage" => false} =
             get(conn, @prefix <> "noves-fi/addresses/#{address.hash}/transactions")
             |> Phoenix.ConnTest.json_response(200)

    assert [] = get(conn, @prefix <> "noves-fi/transaction-descriptions") |> Phoenix.ConnTest.json_response(200)

    assert %{"data" => %{"level" => nil}} =
             get(conn, @prefix <> "xname/addresses/#{address.hash}") |> Phoenix.ConnTest.json_response(200)

    assert %{"message" => "Report unavailable"} =
             get(conn, @prefix <> "solidityscan/smart-contracts/#{address.hash}/report")
             |> Phoenix.ConnTest.json_response(404)
  end

  test "blank and partial credentials are disabled before validation", %{conn: conn} do
    for {key, chain} <- [{" ", "configured"}, {"configured", ""}, {"configured", nil}] do
      Application.put_env(:explorer, NovesFi, api_key: key, chain_name: chain, service_url: "https://example.invalid")
      Application.put_env(:explorer, SolidityScan, api_key: key, chain_id: chain, platform_id: "16")
      assert get(conn, @prefix <> "noves-fi/transaction-descriptions?hashes=abc").status == 200
      assert get(conn, @prefix <> "solidityscan/smart-contracts/invalid/report").status == 404
    end
  end

  test "without a config neither startup nor a request fetches the universal proxy list", %{conn: conn} do
    for url <- [nil, "", " "] do
      Application.put_env(:explorer, UniversalProxy, config_url: url)
      assert UniversalProxy.websocket_proxies() == []
      assert UniversalProxy.parse_proxy_params(%{"platform_id" => "unknown"}).url == nil
      assert get(conn, @prefix <> "unknown?url=unused") |> Phoenix.ConnTest.json_response(200) == nil
    end
  end

  test "disabled metadata and account abstraction stay local", %{conn: conn} do
    for service <- [Metadata, AccountAbstraction], do: Application.put_env(:explorer, service, enabled: false)
    assert get(conn, "/api/v2/proxy/metadata/addresses").status == 501
    assert get(conn, "/api/v2/proxy/account-abstraction/operations").status == 501
  end

  test "configured providers still dispatch", %{conn: conn} do
    Application.put_env(:explorer, :http_client, Configured)
    Application.put_env(:explorer, Xname, api_key: "configured", service_url: "https://example.invalid")
    address = insert(:address)

    assert %{"ok" => true} =
             get(conn, @prefix <> "xname/addresses/#{address.hash}") |> Phoenix.ConnTest.json_response(200)

    assert_received {:get, _, [{"x-api-key", "configured"}]}

    platform = %{base_url: "https://example.invalid", endpoints: %{base: %{path: "/items", method: "get"}}}
    Application.put_env(:explorer, UniversalProxy, config_json: Jason.encode!(%{platforms: %{sample: platform}}))
    assert %{"ok" => true} = get(conn, @prefix <> "sample") |> Phoenix.ConnTest.json_response(200)
    assert_received {:get, "https://example.invalid/items", []}
  end
end
