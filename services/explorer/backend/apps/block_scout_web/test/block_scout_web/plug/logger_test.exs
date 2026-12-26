defmodule BlockScoutWeb.Plug.LoggerTest do
  use BlockScoutWeb.ConnCase

  import ExUnit.CaptureLog

  @address "0x1111111111111111111111111111111111111111"
  @query "0x2222222222222222222222222222222222222222"
  @pattern "/api/v2/addresses/:address_hash_param/transactions"

  setup do
    level = Logger.level()
    Logger.configure(level: :info)
    on_exit(fn -> Logger.configure(level: level) end)
  end

  test "a successful lookup logs only the route", %{conn: conn} do
    log =
      capture_request(fn ->
        assert get(conn, "/api/v2/addresses/#{@address}/transactions?key=#{@query}").status == 200
      end)

    assert log =~ "Sent 200 in "
    assert log =~ "on GET #{@pattern}"
  end

  test "counter timings exclude the address", %{conn: conn} do
    {:ok, hash} = Explorer.Chain.Hash.Address.cast(@address)
    insert(:address, hash: hash)

    log =
      capture_request(fn ->
        assert get(conn, "/api/v2/addresses/#{@address}/tabs-counters?key=#{@query}").status == 200
      end)

    assert log =~ "on GET /api/v2/addresses/:address_hash_param/tabs-counters"
  end

  test "a failed lookup logs only the route", %{conn: conn} do
    log =
      capture_request(fn ->
        assert get(conn, "/api/v2/addresses/#{@address}bad/transactions?key=#{@query}").status == 422
      end)

    assert log =~ "Sent 422 in "
    assert log =~ "on GET #{@pattern}"
  end

  test "a raised lookup and the request process crash report omit arguments", %{conn: conn} do
    {:ok, hash} = Explorer.Chain.Hash.Full.cast(@address <> String.duplicate("3", 24))
    insert(:transaction, hash: hash) |> with_block(status: :ok)
    path = "/api/v2/transactions/#{hash}/raw-trace?key=#{@query}"
    request = build_conn(:get, path)
    Mox.expect(EthereumJSONRPC.Mox, :json_rpc, fn _, _ -> raise "lookup #{@address}" end)

    log =
      capture_request(fn ->
        assert_error_sent(500, fn -> get(conn, path) end)

        reason = {{RuntimeError.exception(@query), []}, {@endpoint, :call, [request, []]}}

        :logger.error(~c"Ranch listener ~p connection ~p stream ~p process ~p reason ~p", [
          :http,
          self(),
          1,
          self(),
          {reason, []}
        ])
      end)

    assert log =~ "Sent 500 in "
    assert log =~ "/api/v2/transactions/:transaction_hash_param/raw-trace"
    assert log =~ "RuntimeError"
  end

  test "an unknown path logs unmatched", %{conn: conn} do
    log = capture_request(fn -> get(conn, "/api/v2/unknown/#{@address}?key=#{@query}") end)
    assert log =~ "on GET unmatched"
  end

  test "RPC and GraphQL never include user inputs", %{conn: conn} do
    log =
      capture_request(fn ->
        get(conn, "/api?module=#{@address}&action=#{@query}")
        get(conn, "/api/v1/graphql?query=#{@address}&variables=#{@query}")
      end)

    assert log =~ "on GET /api"
    assert log =~ "on GET /api/v1/graphql"
  end

  test "channel join logging excludes the topic and payload" do
    socket = %Phoenix.Socket{
      channel: BlockScoutWeb.V2.AddressChannel,
      topic: "addresses:#{@address}",
      private: %{log_join: :info}
    }

    log =
      capture_request(fn ->
        :telemetry.execute([:phoenix, :channel_joined], %{duration: 1000}, %{
          socket: socket,
          result: :ok,
          params: %{"payload" => @query}
        })
      end)

    assert log =~ "on JOIN BlockScoutWeb.V2.AddressChannel"
  end

  test "an unmatched join does not log the topic" do
    socket = %Phoenix.Socket{handler: BlockScoutWeb.V2.UserSocket, serializer: Phoenix.Socket.V2.JSONSerializer}
    message = Jason.encode!(["1", "1", "unknown:#{@address}", "phx_join", %{"input" => @query}])

    log =
      capture_request(fn ->
        assert {:reply, :error, _, _} =
                 BlockScoutWeb.V2.UserSocket.handle_in({message, [opcode: :text]}, {%{channels: %{}}, socket})
      end)

    assert log =~ "Ignoring unmatched topic"
  end

  defp capture_request(fun) do
    log =
      capture_log(
        [
          format: "$metadata[$level] $message\n",
          metadata: [:application, :request_id, :endpoint, :status, :method, :duration]
        ],
        fun
      )

    refute log =~ @address
    refute log =~ @query
    log
  end
end
