defmodule BlockScoutWeb.API.V2.DetailLookupTest do
  use BlockScoutWeb.ConnCase, async: false

  import ExUnit.CaptureLog

  alias Ecto.Changeset
  alias Explorer.Chain.{Address, Data}
  alias Explorer.Chain.Address.DetailLookup
  alias Explorer.Chain.SmartContract.Proxy.Models.Implementation
  alias Explorer.MicroserviceInterfaces.BENS
  alias Explorer.Repo
  alias Explorer.SmartContract.Helper
  alias Explorer.ThirdPartyIntegrations.Sourcify

  @url "http://127.0.0.1"

  defmodule Transport do
    @moduledoc false
    def json_rpc(batch, _) do
      case lookup(:rpc) do
        :error -> {:error, :unavailable}
        target -> {:ok, Enum.map(batch, &answer(&1, target))}
      end
    end

    defp answer(%{id: id, method: "eth_getStorageAt", params: [_, "0x360894" <> _, _]}, target)
         when not is_nil(target) do
      %{id: id, result: "0x" <> String.duplicate("0", 24) <> Base.encode16(target.bytes, case: :lower)}
    end

    defp answer(%{id: id, method: "eth_getStorageAt"}, _), do: %{id: id, result: "0x" <> String.duplicate("0", 64)}
    defp answer(%{id: id, method: "eth_call"}, _), do: %{id: id, error: %{code: 3, message: "execution reverted"}}

    def post(_, body, _, _) do
      [hash] = Jason.decode!(body)["addresses"]

      case lookup(:ens) do
        :error -> {:error, :unavailable}
        :refused -> {:error, :econnrefused}
        nil -> {:ok, %{status_code: 200, body: ~s({"names":{}})}}
        name -> {:ok, %{status_code: 200, body: Jason.encode!(%{names: %{Address.checksum(hash) => name}})}}
      end
    end

    def get(_, _, _) do
      lookup(:source)
      {:ok, %{status_code: 404, body: ~s({"error":"unverified"})}}
    end

    defp lookup(kind) do
      [{_, caller, delay, result}] = :ets.lookup(__MODULE__, kind)
      send(caller, {kind, self()})

      wait(delay)
      if result == :crash, do: exit(:lookup_failed), else: result
    end

    defp wait({:pause_after, delay}) do
      Process.sleep(delay)
      wait(:pause)
    end

    defp wait(:pause) do
      receive do
        :resume -> :ok
      end
    end

    defp wait(delay), do: Process.sleep(delay)
  end

  setup do
    :ets.new(Transport, [:named_table, :public])

    saved =
      for key <- [:json_rpc_named_arguments, :http_client, :proxy, BENS, Sourcify],
          do: {key, Application.fetch_env(:explorer, key)}

    on_exit(fn ->
      Enum.each(saved, fn
        {key, {:ok, value}} -> Application.put_env(:explorer, key, value)
        {key, :error} -> Application.delete_env(:explorer, key)
      end)

      if Process.whereis(DetailLookup), do: ConCache.delete(DetailLookup, :ens)
    end)

    Application.put_env(:explorer, :json_rpc_named_arguments, transport: Transport, transport_options: [url: @url])
    Application.put_env(:explorer, :http_client, Transport)
    Application.put_env(:explorer, BENS, enabled: false)
    Application.put_env(:explorer, Sourcify, enabled: false)

    configure(
      implementation_data_ttl_via_avg_block_time: false,
      fallback_cached_implementation_data_ttl: 10_000,
      implementation_data_fetching_timeout: 4_000
    )

    proxy = insert(:proxy_address)
    contract = insert(:smart_contract, address_hash: proxy.hash, partially_verified: false)
    creation_transaction(contract.address_hash)
    address = %{Address.get(contract.address_hash, []) | smart_contract: contract}
    target = insert(:smart_contract, name: "Logic").address_hash
    stub(:rpc, target)
    visit(insert(:address).hash)
    %{address: address, target: target}
  end

  defp configure(opts) do
    Application.put_env(:explorer, :proxy, Keyword.merge(Application.fetch_env!(:explorer, :proxy), opts))
  end

  defp stub(kind, value, delay \\ 0), do: :ets.insert(Transport, {kind, self(), delay, value})

  defp creation_transaction(hash) do
    transaction = insert(:transaction, created_contract_address_hash: hash, input: contract_code_info().tx_input)
    with_block(transaction, status: :ok)
  end

  defp expired(address, hashes, age \\ 60, name \\ "Logic") do
    insert(:proxy_implementation,
      proxy_address_hash: address.hash,
      proxy_type: if(hashes != [], do: :eip1967),
      address_hashes: hashes,
      names: Enum.map(hashes, fn _ -> name end),
      updated_at: DateTime.add(DateTime.utc_now(), -age)
    )
  end

  defp visit(hash, route \\ "addresses") do
    conn = get(build_conn(), "/api/v2/#{route}/#{hash}")
    assert conn.status == 200
    Jason.decode!(conn.resp_body)
  end

  defp now, do: System.monotonic_time(:millisecond)

  defp await_exit(pid) do
    ref = Process.monitor(pid)
    assert_receive {:DOWN, ^ref, :process, ^pid, _}, 5_000
  end

  test "a new proxy shares one discovery across ten visitors and both routes", %{address: address, target: target} do
    stub(:rpc, target, 120)

    1..10
    |> Task.async_stream(fn _ -> Helper.pre_fetch_implementations(address) end, max_concurrency: 10)
    |> Enum.each(fn result -> assert {:ok, %{address_hashes: [^target], names: ["Logic"]}} = result end)

    assert_received {:rpc, _}
    assert [%{"name" => "Logic"}] = visit(address.hash)["implementations"]
    assert [%{"name" => "Logic"}] = visit(address.hash, "smart-contracts")["implementations"]
    refute_received {:rpc, _}
  end

  test "ten stale visits serve the old implementation and the next sees the upgrade", %{
    address: address,
    target: target
  } do
    old = insert(:smart_contract).address_hash
    expired(address, [old])
    stub(:rpc, target, 800)
    start = now()

    1..10
    |> Task.async_stream(fn _ -> Helper.pre_fetch_implementations(address) end, max_concurrency: 10)
    |> Enum.each(fn result -> assert {:ok, %{address_hashes: [^old]}} = result end)

    assert now() - start < 500
    assert_receive {:rpc, pid}, 500
    await_exit(pid)
    assert [%{"name" => "Logic"}] = visit(address.hash)["implementations"]
    assert [^target] = Implementation.get_proxy_implementations(address.hash).address_hashes
    refute_received {:rpc, _}
  end

  test "a possible proxy renews an expired empty row once", %{address: address} do
    expired(address, [])
    stub(:rpc, nil)
    assert [] == visit(address.hash)["implementations"]
    assert_receive {:rpc, pid}, 500
    await_exit(pid)
    timestamp = Implementation.get_proxy_implementation_updated_at(address.hash, [])
    refute Implementation.check_implementation_refetch_necessity(timestamp)
    assert [] == visit(address.hash, "smart-contracts")["implementations"]
    refute_received {:rpc, _}
  end

  test "verified plain bytecode skips discovery until the stored code delegates" do
    plain = insert(:address, contract_code: "0x61f2f45000", verified: true)
    insert(:smart_contract, address_hash: plain.hash)
    creation_transaction(plain.hash)
    assert [] == visit(plain.hash)["implementations"]
    expired(plain, [], 700)
    assert [] == visit(plain.hash, "smart-contracts")["implementations"]
    refute_receive {:rpc, _}

    plain
    |> Changeset.change(contract_code: %Data{bytes: <<0x60, 0, 0xF4, 0>>})
    |> Repo.update!()

    assert [%{"name" => "Logic"}] = visit(plain.hash, "smart-contracts")["implementations"]
    assert_received {:rpc, _}
  end

  test "a week-old proxy returns its upgraded address and name on the first visit", %{address: address, target: target} do
    old = insert(:smart_contract).address_hash
    expired(address, [old], 604_800, "Previous")
    stub(:rpc, target, 80)
    expected = Address.checksum(target)
    assert [%{"address_hash" => ^expected, "name" => "Logic"}] = visit(address.hash)["implementations"]
    assert_received {:rpc, _}
    assert [^target] = Implementation.get_proxy_implementations(address.hash).address_hashes
    refute_received {:rpc, _}
  end

  test "an old negative result respects the configured maximum age", %{address: address} do
    configure(implementation_data_max_age: 30_000)
    expired(address, [])
    assert [%{"name" => "Logic"}] = visit(address.hash, "smart-contracts")["implementations"]
    assert_received {:rpc, _}
  end

  test "a short maximum age renews an unchanged implementation before the block TTL", %{
    address: address,
    target: target
  } do
    configure(implementation_data_max_age: 3_000)
    expired(address, [target], 5)
    assert %{address_hashes: [^target]} = Helper.pre_fetch_implementations(address)
    assert_received {:rpc, _}
    assert %{address_hashes: [^target]} = Helper.pre_fetch_implementations(address)
    refute_received {:rpc, _}
  end

  test "an old proxy can lose its implementation", %{address: address, target: target} do
    expired(address, [target], 700)
    stub(:rpc, nil)
    assert [] == visit(address.hash)["implementations"]
    assert_received {:rpc, _}
    assert [] == Implementation.get_proxy_implementations(address.hash).address_hashes
  end

  test "a late upgrade falls back to old data within the first visit budget", %{address: address, target: target} do
    old = insert(:smart_contract).address_hash
    expired(address, [old], 601)
    stub(:rpc, target, 850)
    start = now()
    assert %{address_hashes: [^old]} = Helper.pre_fetch_implementations(address)
    assert (now() - start) in 480..750
    assert_received {:rpc, pid}
    await_exit(pid)
    assert %{address_hashes: [^target]} = Helper.pre_fetch_implementations(address)
    refute_received {:rpc, _}
  end

  for delay <- [800, 3_000] do
    test "first discovery at #{delay} ms finishes after the page returns", %{address: address, target: target} do
      stub(:rpc, target, {:pause_after, unquote(delay)})
      assert_discovery_timeout(address.hash)
      assert_received {:rpc, pid}
      assert Process.alive?(pid)
      send(pid, :resume)
      await_exit(pid)
      assert [%{"name" => "Logic"}] = visit(address.hash)["implementations"]
      refute_received {:rpc, _}
    end
  end

  # Measure the deadline set at discovery, excluding request setup and rendering.
  defp assert_discovery_timeout(hash) do
    Code.ensure_loaded!(DetailLookup)
    session = :trace.session_create(:discovery, self(), [])

    try do
      1 = :trace.function(session, {DetailLookup, :start, 3}, true, [])
      1 = :trace.function(session, {DetailLookup, :wait, 2}, [{:_, [], [{:return_trace}]}], [])

      request =
        Task.async(fn ->
          :trace.process(session, self(), true, [:call, :monotonic_timestamp])
          visit(hash, "smart-contracts")
        end)

      assert [] == Task.await(request)["implementations"]
      pid = request.pid
      assert_receive {:trace_ts, ^pid, :call, {DetailLookup, :start, [{:proxy, ^hash}, _, _]}, start}
      assert_receive {:trace_ts, ^pid, :call, {DetailLookup, :wait, [_, deadline]}, _}
      assert_receive {:trace_ts, ^pid, :return_from, {DetailLookup, :wait, 2}, :timeout, finish}
      assert (deadline - System.convert_time_unit(start, :native, :millisecond)) in 480..500
      assert System.convert_time_unit(finish, :native, :millisecond) >= deadline
    after
      :trace.session_destroy(session)
    end
  end

  test "a never answering node is stopped at the worker limit and rests", %{address: address} do
    configure(implementation_data_first_fetch_timeout: 40, implementation_data_fetching_timeout: 300)
    stub(:rpc, nil, :infinity)
    start = now()
    assert is_nil(Helper.pre_fetch_implementations(address))
    assert (now() - start) in 35..220
    assert_received {:rpc, pid}
    assert Process.alive?(pid)
    await_exit(pid)
    assert (now() - start) in 280..900
    assert is_nil(Helper.pre_fetch_implementations(address))
    refute_received {:rpc, _}
  end

  for mode <- [:error, :crash] do
    @tag capture_log: true
    test "node #{mode} leaves the page alive and backs off", %{address: address} do
      stub(:rpc, unquote(mode))
      assert [] == visit(address.hash)["implementations"]
      assert_received {:rpc, _}
      assert [] == visit(address.hash)["implementations"]
      refute_received {:rpc, _}
      assert is_nil(Implementation.get_proxy_implementations(address.hash))
    end
  end

  test "non-page calls keep their timeout and zero-wait callbacks", %{address: address, target: target} do
    configure(implementation_data_first_fetch_timeout: 10)
    stub(:rpc, target, 650)
    assert %{address_hashes: [^target]} = Implementation.get_implementation(address.smart_contract)
    caller = self()
    callback = fn result, uid -> send(caller, {uid, result}) end

    assert is_nil(
             Implementation.get_implementation(insert(:smart_contract), timeout: 0, uid: :ready, callback: callback)
           )

    assert_receive {:ready, %{address_hashes: [^target]}}, 1_500
  end

  test "unchanged data only renews after expiry and older changes cannot replace it", %{
    address: address,
    target: target
  } do
    expired(address, [])
    attrs = %{proxy_address_hash: address.hash, address_hashes: [], proxy_type: nil}
    Implementation.save_implementation_data(attrs, [])
    current = Implementation.get_proxy_implementation_updated_at(address.hash, [])
    refute Implementation.check_implementation_refetch_necessity(current)
    Implementation.save_implementation_data(attrs, [])
    assert current == Implementation.get_proxy_implementation_updated_at(address.hash, [])
    changed = %{attrs | proxy_type: :eip1967, address_hashes: [target]}
    Implementation.save_implementation_data(changed, [])
    Implementation.save_implementation_data(Map.put(attrs, :observed_at, current), [])
    assert %{address_hashes: [^target]} = Implementation.get_proxy_implementations(address.hash)
  end

  test "the name arrives on the first visit, refreshes after 30 seconds and can be cleared" do
    Application.put_env(:explorer, BENS, enabled: true, service_url: @url)
    hash = insert(:address).hash
    stub(:ens, "first.eth")
    assert visit(hash)["ens_domain_name"] == "first.eth"
    assert_received {:ens, _}
    assert visit(hash)["ens_domain_name"] == "first.eth"
    refute_received {:ens, _}
    assert {"first.eth", until} = ConCache.get(BENS, hash)
    assert (until - now()) in 29_000..30_000
    ConCache.put(BENS, hash, {"first.eth", now() - 1})
    stub(:ens, nil)
    assert is_nil(visit(hash)["ens_domain_name"])
    assert_received {:ens, _}
  end

  test "a late name preserves the previous answer and updates in the background" do
    Application.put_env(:explorer, BENS, enabled: true, service_url: @url, detail_fetch_timeout: 50)
    hash = build(:address).hash
    ConCache.put(BENS, hash, {"old.eth", now() - 1})
    stub(:ens, "new.eth", 500)
    start = now()
    assert visit(hash)["ens_domain_name"] == "old.eth"
    assert (now() - start) in 40..350
    assert_received {:ens, pid}
    await_exit(pid)
    assert visit(hash)["ens_domain_name"] == "new.eth"
    refute_received {:ens, _}
  end

  for mode <- [:error, :crash] do
    @tag capture_log: true
    test "name service #{mode} preserves the last name and cools down only that address" do
      Application.put_env(:explorer, BENS, enabled: true, service_url: @url)
      hash = insert(:address).hash
      ConCache.put(BENS, hash, {"known.eth", now() - 1})
      stub(:ens, unquote(mode))
      assert visit(hash)["ens_domain_name"] == "known.eth"
      assert_received {:ens, _}
      assert {:cooldown, until} = ConCache.get(DetailLookup, {:ens, hash})
      assert (until - now()) in 29_000..30_000
      stub(:ens, "other.eth")
      assert visit(hash)["ens_domain_name"] == "known.eth"
      refute_received {:ens, _}
      assert visit(build(:address).hash)["ens_domain_name"] == "other.eth"
      assert_received {:ens, _}
    end
  end

  @tag capture_log: true
  test "a refused connection pauses all name lookups immediately" do
    Application.put_env(:explorer, BENS, enabled: true, service_url: @url)
    stub(:ens, :refused)
    assert is_nil(visit(build(:address).hash)["ens_domain_name"])
    assert_received {:ens, _}
    assert {:cooldown, until} = ConCache.get(DetailLookup, :ens)
    assert (until - now()) in 29_000..30_000
    visit(build(:address).hash)
    refute_received {:ens, _}
  end

  @tag capture_log: true
  test "only consecutive failures for three different addresses pause the service" do
    Application.put_env(:explorer, BENS, enabled: true, service_url: @url)

    for value <- [:error, :error, "healthy.eth", :error, :error, :error] do
      stub(:ens, value)
      visit(build(:address).hash)
      assert_received {:ens, _}
    end

    assert {:cooldown, _} = ConCache.get(DetailLookup, :ens)
    visit(build(:address).hash)
    refute_received {:ens, _}
  end

  test "a name worker timeout does not suppress a different address" do
    Application.put_env(:explorer, BENS, enabled: true, service_url: @url)
    stub(:ens, nil, :infinity)
    hash = build(:address).hash
    {pid, _} = BENS.start_address_lookup(hash)
    assert_receive {:ens, _}
    assert :finished == DetailLookup.wait(pid, now() + 6_000)
    assert {:cooldown, _} = ConCache.get(DetailLookup, {:ens, hash})
    stub(:ens, "next.eth")
    assert visit(build(:address).hash)["ens_domain_name"] == "next.eth"
  end

  test "full name capacity still allows joining existing work and skips excess misses" do
    Application.put_env(:explorer, BENS, enabled: true, service_url: @url)
    stub(:ens, "ready.eth", :pause)
    hashes = for _ <- 1..32, do: build(:address).hash
    lookups = Enum.map(hashes, &BENS.start_address_lookup/1)
    {first, _} = hd(lookups)
    assert {^first, _} = BENS.start_address_lookup(hd(hashes))
    assert {nil, _} = BENS.start_address_lookup(build(:address).hash)
    assert length(Task.Supervisor.children(Explorer.NameLookupSupervisor)) == 32

    for _ <- hashes do
      assert_receive {:ens, pid}
      send(pid, :resume)
    end

    for {pid, _} <- lookups, do: await_exit(pid)
    refute_received {:ens, _}
    stub(:ens, "recovered.eth")
    assert visit(build(:address).hash)["ens_domain_name"] == "recovered.eth"
  end

  test "disabled and unconfigured name service skip requests and logging" do
    stub(:ens, "unused.eth")
    hash = insert(:address).hash

    for config <- [[enabled: false, service_url: @url], [enabled: true, service_url: nil]] do
      Application.put_env(:explorer, BENS, config)
      assert is_nil(BENS.start_address_lookup(hash))
      log = capture_log(fn -> assert is_nil(visit(hash)["ens_domain_name"]) end)
      refute log =~ "BENS"
      refute_received {:ens, _}
    end
  end

  test "name and implementation lookups overlap", %{address: address, target: target} do
    Application.put_env(:explorer, BENS, enabled: true, service_url: @url, detail_fetch_timeout: 2_000)
    stub(:ens, "contract.eth", :pause)
    stub(:rpc, target, :pause)
    request = Task.async(fn -> visit(address.hash) end)
    assert_receive {:ens, ens}, 500
    assert_receive {:rpc, rpc}, 500
    send(ens, :resume)
    send(rpc, :resume)
    assert %{"ens_domain_name" => "contract.eth", "implementations" => [%{"name" => "Logic"}]} = Task.await(request)
  end

  test "a source lookup does not delay the contract or repeat on the next visit" do
    Application.put_env(:explorer, Sourcify, enabled: true, server_url: @url, chain_id: "1")
    hash = insert(:contract_address).hash
    creation_transaction(hash)
    stub(:source, nil, 800)
    stub(:rpc, nil)
    start = now()
    visit(hash, "smart-contracts")
    assert now() - start < 600
    assert_receive {:source, pid}, 500
    await_exit(pid)
    visit(hash, "smart-contracts")
    refute_received {:source, _}
  end
end
