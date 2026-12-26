defmodule Explorer.Chain.SignatureDecoderTest do
  use Explorer.DataCase

  import ExUnit.CaptureLog

  alias ABI.TypeEncoder
  alias Explorer.Chain.{Address, Data, Hash, Log, Transaction}
  alias Explorer.SmartContract.SigProviderInterface
  alias Plug.Conn

  @transfer <<0xA9059CBB::32, 1::256, 1::256>>
  @transfer_from <<0x23B872DD::32, 1::256, 1::256, 1::256>>
  @approve <<0x095EA7B3::32, 1::256, 42::256>>
  @unknown <<0x42966C68::32, 1::256>>
  @path "/api/v1/abi/function"

  # Load the HTTP stack outside the measured timeout. The first request in a
  # test VM can include loading the adapter and server modules from disk.
  setup_all do
    bypass = Bypass.open()
    Bypass.expect_once(bypass, fn conn -> respond(conn, []) end)
    client = Tesla.client([], Tesla.Adapter.Mint)
    assert {:ok, %{status: 200}} = Tesla.get(client, "http://127.0.0.1:#{bypass.port}/")
    :ok
  end

  setup do
    bypass = Bypass.open()
    old = Application.get_env(:explorer, SigProviderInterface)
    adapter = Application.get_env(:tesla, :adapter)

    on_exit(fn ->
      Application.put_env(:explorer, SigProviderInterface, old)
      Application.put_env(:tesla, :adapter, adapter)
    end)

    Application.put_env(:tesla, :adapter, Tesla.Adapter.Mint)

    Application.put_env(:explorer, SigProviderInterface,
      enabled: true,
      service_url: "http://127.0.0.1:#{bypass.port}"
    )

    %{bypass: bypass}
  end

  defp abi(name, types, indexed \\ []) do
    inputs =
      Enum.with_index(types, fn type, i ->
        %{"type" => type, "name" => "arg#{i}", "indexed" => i in indexed}
      end)

    %{"name" => name, "inputs" => inputs}
  end

  defp tx(data, address \\ %Address{contract_code: %Data{bytes: <<1>>}, smart_contract: nil}) do
    %Transaction{input: %Data{bytes: data}, to_address: address, to_address_hash: address.hash}
  end

  defp decode(tx) do
    tx |> Transaction.decoded_input_data(false, []) |> Transaction.format_decoded_input()
  end

  defp respond(conn, body), do: Conn.resp(conn, 200, Jason.encode!(body))

  defp log(signature, topics, data) do
    [a, b, c] = Enum.map(topics, &<<&1::256>>) ++ List.duplicate(nil, 3 - length(topics))

    %Log{
      first_topic: topic(ExKeccak.hash_256(signature)),
      second_topic: topic(a),
      third_topic: topic(b),
      fourth_topic: topic(c),
      data: %Data{bytes: data}
    }
  end

  defp topic(nil), do: nil

  defp topic(bytes) do
    {:ok, value} = Hash.Full.cast(bytes)
    value
  end

  test "colliding transfer signatures cannot override standards or malformed standard input", %{
    bypass: b
  } do
    parent = self()

    Bypass.stub(b, "GET", @path, fn conn ->
      send(parent, :requested)

      case Conn.fetch_query_params(conn).params["txInput"] do
        "0xa9059cbb" <> _ ->
          respond(conn, [
            abi("workMyDirefulOwner", ~w(uint256 uint256)),
            abi("join_tg_invmru_haha_fd06787", ~w(address bool)),
            abi("transfer", ~w(address uint256))
          ])

        "0x23b872dd" <> _ ->
          respond(conn, [
            abi("watch_tg_invmru_faebe36", ~w(bool bool bool)),
            abi("transferFrom", ~w(address address uint256))
          ])
      end
    end)

    assert {:ok, "a9059cbb", "transfer(address to, uint256 amount)", [_, {"amount", "uint256", 1}]} =
             decode(tx(@transfer))

    assert {:ok, "23b872dd", "transferFrom(address from, address to, uint256 amount)", _} =
             decode(tx(@transfer_from))

    refute decode(tx(@transfer <> <<0::256>>))
    refute decode(tx(<<0xA9059CBB::32, 1::1, 0::255, 1::256>>))
    refute_received :requested
  end

  test "mixed list and individual approvals prefer token type to the stored NFT wording" do
    insert(:contract_method,
      identifier: <<0x095EA7B3::32>>,
      abi: %{
        "type" => "function",
        "name" => "approve",
        "inputs" => [
          %{"type" => "address", "name" => "to"},
          %{"type" => "uint256", "name" => "tokenId"}
        ]
      }
    )

    coin = insert(:contract_address)
    nft = insert(:contract_address)
    insert(:token, type: "ERC-20", contract_address: coin)
    insert(:token, type: "ERC-721", contract_address: nft)

    items = [
      tx(@approve, coin),
      tx(@approve, nft),
      tx(@approve, insert(:contract_address)),
      tx(@transfer_from, nft)
    ]

    results = Enum.map(items, &decode/1)

    assert Enum.map(results, &elem(&1, 2)) == [
             "approve(address spender, uint256 amount)",
             "approve(address to, uint256 tokenId)",
             "approve(address spender, uint256 amount)",
             "transferFrom(address from, address to, uint256 tokenId)"
           ]

    assert Transaction.decode_transactions(items, true, []) == results
  end

  test "verified contract and cached proxy implementation precede a colliding standard" do
    address = insert(:contract_address)
    proxy = insert(:contract_address)
    entry = Map.put(abi("workMyDirefulOwner", ~w(uint256 uint256)), "type", "function")
    insert(:smart_contract, address_hash: address.hash, abi: [entry])

    insert(:proxy_implementation,
      proxy_address_hash: proxy.hash,
      proxy_type: :eip1967,
      address_hashes: [address.hash],
      names: ["Token"]
    )

    assert [{:ok, _, "workMyDirefulOwner(uint256 arg0, uint256 arg1)", _} = result, result] =
             Transaction.decode_transactions(
               [tx(@transfer, address), tx(@transfer, proxy)],
               true,
               []
             )
  end

  test "bulk method lookup happens before the provider, including on a detail page", %{bypass: b} do
    parent = self()

    Bypass.stub(b, "GET", @path, fn conn ->
      send(parent, :requested)
      respond(conn, [])
    end)

    insert(:contract_method)
    address = insert(:contract_address)
    call = tx(ABI.encode("set(uint256)", [42]), address)
    assert [{:ok, _, "set(uint256 x)", _}] = Transaction.decode_transactions([call], false, [])

    assert [nil, nil] =
             Transaction.decode_transactions(
               [tx(@unknown, address), tx(@unknown, address)],
               false,
               []
             )

    refute_received :requested
  end

  test "only the answer that round trips the full calldata survives", %{bypass: b} do
    Bypass.expect_once(b, "GET", @path, fn conn ->
      respond(conn, [
        nil,
        "invalid",
        abi("collate_propagate_storage", ["bytes16"]),
        abi("burn", ["uint256"]),
        abi("burn", ["uint256"])
      ])
    end)

    assert {:ok, "42966c68", "burn(uint256 arg0)", [{"arg0", "uint256", 1}]} =
             decode(tx(@unknown))
  end

  test "two different exact signatures leave the decoded field empty", %{bypass: b} do
    Bypass.expect_once(b, "GET", @path, fn conn ->
      respond(conn, [abi("burn", ["uint256"]), abi("collate_propagate_storage", ["bytes16"])])
    end)

    refute decode(tx(<<0x42966C68::32, 0::256>>))
  end

  test "truncated batches never drop a row", %{bypass: b} do
    Bypass.expect_once(b, fn conn -> respond(conn, []) end)
    event = log("Note(uint256)", [], <<42::256>>)

    assert [{2, {:error, :could_not_decode}}, {9, {:error, :could_not_decode}}] =
             Log.decode_events_batch_via_sig_provider(
               [{2, %{log: event}}, {9, %{log: event}}],
               false
             )
  end

  test "trailing data and wrong selectors give no name", %{bypass: b} do
    Bypass.expect_once(b, "GET", @path, fn conn ->
      respond(conn, [abi("burn", ["uint256"]), abi("other", ~w(uint256 uint256))])
    end)

    refute decode(tx(@unknown <> <<0::256>>))
  end

  test "Transfer and Approval use the full topic and indexed layout in a mixed batch" do
    for {name, second} <- [{"Transfer", "to"}, {"Approval", "spender"}] do
      signature = name <> "(address,address,uint256)"
      coin = log(signature, [1, 2], <<3::256>>)
      nft = log(signature, [1, 2, 3], <<>>)

      assert {{:error, :contract_not_verified,
               [{:ok, _, _, [_, {^second, _, true, _}, {"value", "uint256", false, 3}]}]}, acc} =
               Log.decode(coin, %Transaction{}, [], false, true, nil)

      assert {{:error, :contract_not_verified, [{:ok, _, _, [_, _, {"tokenId", "uint256", true, 3}]}]}, ^acc} =
               Log.decode(nft, %Transaction{}, [], false, true, [], acc)

      assert {{:error, :could_not_decode}, _} =
               Log.decode(%{nft | data: coin.data}, %Transaction{}, [], false, true, [])
    end
  end

  test "ERC-1155 TransferBatch decodes both dynamic arrays" do
    data = TypeEncoder.encode([[3, 4], [5, 6]], List.duplicate({:array, {:uint, 256}}, 2))
    batch = log("TransferBatch(address,address,address,uint256[],uint256[])", [1, 2, 3], data)

    assert {{:error, :contract_not_verified,
             [{:ok, _, _, [_, _, _, {"ids", _, false, [3, 4]}, {"values", _, false, [5, 6]}]}]}, _} =
             Log.decode(batch, %Transaction{}, [], true, true, [])
  end

  test "single event checks every answer and rejects noncanonical data and ambiguous indexing", %{
    bypass: b
  } do
    good = abi("Note", ~w(address uint256), [0])
    other = abi("Note", ~w(address uint256), [1])
    Bypass.expect(b, "GET", "/api/v1/abi/event", fn conn -> respond(conn, [other, good]) end)
    event = log("Note(address,uint256)", [2], <<1::1, 0::255>>)

    assert {:error, :contract_not_verified, [{:ok, _, "Note(address indexed arg0, uint256 arg1)", _}]} =
             Log.decode_event_via_sig_provider(event, nil, false)

    for data <- [<<1::256>>, <<1::256, 0::256>>] do
      assert {:error, :could_not_decode} =
               Log.decode_event_via_sig_provider(%{event | data: %Data{bytes: data}}, nil, false)
    end
  end

  test "one batch handles duplicated logs, malformed candidates and remembered misses", %{
    bypass: b
  } do
    event = log("Note(uint256)", [], <<42::256>>)
    miss = log("Other(uint256)", [], <<5::256>>)

    Bypass.expect_once(b, fn conn ->
      assert conn.method == "POST"
      {:ok, body, conn} = Conn.read_body(conn)
      assert %{"requests" => [_, _]} = Jason.decode!(body)
      respond(conn, [%{abi: [nil, abi("Note", ["uint256"])]}, %{abi: []}])
    end)

    input = [{4, %{log: event}}, {3, %{log: miss}}, {2, %{log: event}}]

    assert [
             {4, {:error, :contract_not_verified, [{:ok, _, "Note(uint256 arg0)", _}]} = result},
             {3, {:error, :could_not_decode}},
             {2, result}
           ] = Log.decode_events_batch_via_sig_provider(input, false)

    assert [{3, {:error, :could_not_decode}}] =
             Log.decode_events_batch_via_sig_provider([{3, %{log: miss}}], false)
  end

  test "empty response is remembered", %{bypass: b} do
    Bypass.expect_once(b, "GET", @path, fn conn -> respond(conn, []) end)
    refute decode(tx(@unknown))
    refute decode(tx(@unknown))
  end

  test "a 502 suppresses further requests and logs once across different inputs", %{bypass: b} do
    Bypass.expect_once(b, "GET", @path, fn conn -> Conn.resp(conn, 502, "unavailable") end)

    output =
      capture_log(fn ->
        refute decode(tx(@unknown))
        refute decode(tx(<<0x42966C68::32, 2::256>>))
      end)

    assert length(Regex.scan(~r/Signature provider unavailable/, output)) == 1
  end

  test "a hanging provider is cut off and the next miss is local", %{bypass: b} do
    parent = self()

    Bypass.stub(b, "GET", @path, fn conn ->
      send(parent, :provider_request)
      # The client closes the connection before this handler can reply.
      Bypass.pass(b)
      Process.sleep(2_000)
      respond(conn, [])
    end)

    assert nil ==
             Transaction.format_decoded_input(Transaction.decoded_input_data(tx(@unknown), true, []))

    {elapsed, nil} = :timer.tc(fn -> decode(tx(@unknown)) end)
    {cached, nil} = :timer.tc(fn -> decode(tx(@unknown)) end)
    assert_received :provider_request
    refute_received :provider_request
    assert elapsed >= 1_450_000
    assert elapsed < 1_900_000
    assert cached < 250_000
  end

  test "verified arguments still decode when calldata has a suffix" do
    address = insert(:contract_address)
    entry = Map.put(abi("burn", ["uint256"]), "type", "function")
    insert(:smart_contract, address_hash: address.hash, abi: [entry])

    assert [{:ok, "42966c68", "burn(uint256 arg0)", [{"arg0", "uint256", 1}]}] =
             Transaction.decode_transactions([tx(@unknown <> <<1, 2, 3>>, address)], false, [])
  end

  for status <- [400, 404, 422] do
    test "a #{status} is remembered only for the rejected input", %{bypass: b} do
      status = unquote(status)
      parent = self()

      Bypass.expect(b, "GET", @path, fn conn ->
        input = Conn.fetch_query_params(conn).params["txInput"]
        send(parent, {:requested, input})

        if input == to_string(tx(@unknown).input) do
          Conn.resp(conn, status, "rejected")
        else
          respond(conn, [abi("burn", ["uint256"])])
        end
      end)

      for _ <- 1..2, do: assert({:ok, []} = SigProviderInterface.decode_function_call(tx(@unknown).input))
      other = tx(<<0x42966C68::32, 2::256>>)
      for _ <- 1..2, do: assert({:ok, _, "burn(uint256 arg0)", _} = decode(other))
      assert_received {:requested, _}
      assert_received {:requested, _}
      refute_received {:requested, _}
    end
  end

  for {status, body} <- [{429, "busy"}, {500, "error"}, {200, "invalid"}] do
    test "endpoint cooldown after #{status} with #{body} body", %{bypass: b} do
      Bypass.expect_once(b, fn conn -> Conn.resp(conn, unquote(status), unquote(body)) end)
      assert {:error, :unavailable} = SigProviderInterface.decode_function_call(tx(@unknown).input)
      assert {:error, :unavailable} = SigProviderInterface.decode_event([], "0x")
    end
  end

  test "a refused connection cools down the endpoint", %{bypass: b} do
    Bypass.down(b)
    assert {:error, :unavailable} = SigProviderInterface.decode_function_call(tx(@unknown).input)
    Bypass.up(b)
    assert {:error, :unavailable} = SigProviderInterface.decode_event([], "0x")
  end

  test "other status codes and valid JSON of the wrong shape do not disable the endpoint", %{bypass: b} do
    Bypass.expect(b, fn conn ->
      case conn.request_path do
        @path -> Conn.resp(conn, 403, "forbidden")
        _ -> respond(conn, %{})
      end
    end)

    assert {:error, :request_failed} = SigProviderInterface.decode_function_call(tx(@unknown).input)
    assert {:error, :invalid_response} = SigProviderInterface.decode_event([], "0x")
    assert {:error, :request_failed} = SigProviderInterface.decode_function_call(tx(@unknown).input)
  end

  test "a short answer suppresses just that batch and does not poison a subset", %{bypass: b} do
    parent = self()

    Bypass.expect(b, fn conn ->
      {:ok, body, conn} = Conn.read_body(conn)
      send(parent, {:batch, length(Jason.decode!(body)["requests"])})
      respond(conn, [%{abi: [abi("Note", ["uint256"])]}])
    end)

    a = {1, %{log: log("Note(uint256)", [], <<1::256>>)}}
    b = {2, %{log: log("Note(uint256)", [], <<2::256>>)}}

    for _ <- 1..2 do
      assert [{1, {:error, :could_not_decode}}, {2, {:error, :could_not_decode}}] =
               Log.decode_events_batch_via_sig_provider([a, b], false)
    end

    for _ <- 1..2 do
      assert [{2, {:error, :contract_not_verified, [{:ok, _, "Note(uint256 arg0)", _}]}}] =
               Log.decode_events_batch_via_sig_provider([b], false)
    end

    assert_received {:batch, 2}
    assert_received {:batch, 1}
    refute_received {:batch, _}
  end

  test "cache stays bounded even for more distinct events than slots", %{bypass: b} do
    requests = for i <- 1..1_100, do: %{topics: "0x01", data: to_string(i)}
    results = List.duplicate(%{"abi" => []}, length(requests))
    Bypass.expect_once(b, fn conn -> respond(conn, results) end)
    assert {:ok, ^results} = SigProviderInterface.decode_events_in_batch(requests)
    assert ConCache.size(SigProviderInterface) in 1..1_024
  end

  for delay <- [1_000, 5_000, :never] do
    test "call lists skip the provider and detail waits once with delay #{delay}", %{bypass: b} do
      delay = unquote(delay)
      delayed_response(b, delay, [abi("burn", ["uint256"])])
      address = insert(:contract_address)
      call = tx(@unknown, address)

      assert [nil] = Transaction.decode_transactions([call], true, [])
      assert [nil, nil] = Transaction.decode_transactions([call, call], false, [])
      refute_received {:provider, _}

      read = fn -> Transaction.decode_transactions([call], false, []) end
      {elapsed, result} = :timer.tc(read)
      assert_received {:provider, "GET", pid}
      send(pid, :finish)
      assert_delay(delay, elapsed)

      if unquote(delay == 1_000) do
        assert [{:ok, _, "burn(uint256 arg0)", _}] = result
      else
        assert [nil] = result
      end

      assert ^result = read.()
      refute_received {:provider, _}
    end

    test "event lists make one batch request with delay #{delay}", %{bypass: b} do
      delay = unquote(delay)
      delayed_response(b, delay, List.duplicate(%{abi: [abi("Note", ["uint256"])]}, 2))
      events = for i <- 1..2, do: {i, %{log: log("Note(uint256)", [], <<i::256>>)}}
      read = fn -> Log.decode_events_batch_via_sig_provider(events, false) end
      {elapsed, result} = :timer.tc(read)
      assert_received {:provider, "POST", pid}
      send(pid, :finish)
      assert_delay(delay, elapsed)

      for {i, decoded} <- result do
        if unquote(delay == 1_000) do
          assert {:error, :contract_not_verified, [{:ok, _, "Note(uint256 arg0)", [{_, _, false, ^i}]}]} = decoded
        else
          assert {:error, :could_not_decode} = decoded
        end
      end

      assert length(result) == 2
      assert ^result = read.()
      refute_received {:provider, _}
    end
  end

  defp delayed_response(bypass, delay, result) do
    parent = self()

    Bypass.expect(bypass, fn conn ->
      send(parent, {:provider, conn.method, self()})

      # A timeout closes the socket while the handler is still waiting.
      # Count requests in the test process even when no response can be sent.
      if delay != 1_000, do: Bypass.pass(bypass)

      if delay == :never or delay > 1_500 do
        receive do
          :finish -> Plug.Conn.halt(conn)
        end
      else
        Process.sleep(delay)
        respond(conn, result)
      end
    end)
  end

  # Include scheduler and database overhead outside the HTTP timeout.
  defp assert_delay(1_000, elapsed), do: assert(elapsed in 1_000_000..1_900_000)
  defp assert_delay(_, elapsed), do: assert(elapsed in 1_450_000..1_900_000)
end
