defmodule BlockScoutWeb.SpecsTest do
  use ExUnit.Case, async: false

  import ExUnit.CaptureLog
  import Phoenix.ConnTest

  alias BlockScoutWeb.API.V2.OptimismController
  alias BlockScoutWeb.Routers.{AccountRouter, ApiRouter}
  alias BlockScoutWeb.Specs
  alias BlockScoutWeb.Specs.{Private, Public}
  alias OpenApiSpex.{OpenApi, Operation, Paths}
  alias OpenApiSpex.Plug.{CastAndValidate, PersistentTermCache, PutApiSpec}

  defmodule CountingCache do
    @behaviour OpenApiSpex.Plug.Cache

    defdelegate get(module), to: PersistentTermCache
    defdelegate erase(module), to: PersistentTermCache

    def put(module, value) do
      :ets.update_counter(__MODULE__, module, 1, {module, 0})
      PersistentTermCache.put(module, value)
    end

    def writes(module), do: :ets.lookup_element(__MODULE__, module, 2, 0)
  end

  defmodule ExampleController do
    def open_api_operation(:invalid), do: raise("private operation detail")
    def open_api_operation(:skip), do: false
    def open_api_operation(action), do: %Operation{operationId: Atom.to_string(action), responses: %{}}
  end

  defmodule ExampleSpec do
    def route_groups do
      [
        for action <- [:invalid, :skip, :valid] do
          %{verb: :get, path: "/#{action}", plug: ExampleController, plug_opts: action}
        end
      ]
    end

    def spec([routes]),
      do: %OpenApi{info: %OpenApiSpex.Info{title: "Example", version: "1"}, paths: Paths.from_routes(routes)}
  end

  defmodule MissingSpec do
    def route_groups, do: [[%{verb: :get, path: "/", plug: ExampleController, plug_opts: :missing}]]
    def spec(_groups), do: ExampleSpec.spec([[]])
  end

  defmodule RaisingSpec do
    def route_groups, do: []
    def spec(_groups), do: raise(ArgumentError, "private description detail")
  end

  defmodule ThrowingSpec do
    def route_groups, do: []
    def spec(_groups), do: throw({:invalid, "private throw detail"})
  end

  defmodule FailingCache do
    def put(_module, _value), do: raise("private write detail")
  end

  setup do
    :ets.new(CountingCache, [:named_table, :public])
    previous = Application.fetch_env(:open_api_spex, :cache_adapter)
    Application.put_env(:open_api_spex, :cache_adapter, CountingCache)

    on_exit(fn ->
      PersistentTermCache.erase(ExampleSpec)
      PersistentTermCache.erase(MissingSpec)

      case previous do
        :error -> Application.delete_env(:open_api_spex, :cache_adapter)
        {:ok, adapter} -> Application.put_env(:open_api_spex, :cache_adapter, adapter)
      end
    end)
  end

  test "an unresolved operation ID identifies the action" do
    log = capture_log(fn -> assert :ok = Specs.prepare(MissingSpec) end)
    assert [warning] = String.split(log, "\n", trim: true)
    assert warning =~ "ExampleController.missing"
    assert CountingCache.writes(MissingSpec) == 1
  end

  test "a failed declaration leaves the other operations available" do
    warning = preparation_warning(ExampleSpec)
    assert warning == "Cannot prepare #{inspect(ExampleController)}.invalid: error RuntimeError"
    refute warning =~ "private operation detail"
    assert CountingCache.writes(ExampleSpec) == 1
    {_, lookup} = CountingCache.get(ExampleSpec)
    assert %Operation{operationId: "valid"} = lookup[{ExampleController, :valid}]
    refute Map.has_key?(lookup, {ExampleController, :skip})
  end

  test "a failed description identifies the exception without its message" do
    warning = preparation_warning(RaisingSpec)
    assert warning == "Cannot prepare #{inspect(RaisingSpec)}: error ArgumentError"
    refute warning =~ "private description detail"
  end

  test "a thrown term is omitted from the warning" do
    warning = preparation_warning(ThrowingSpec)
    assert warning == "Cannot prepare #{inspect(ThrowingSpec)}: throw"
    refute warning =~ "private throw detail"
  end

  test "a failed cache write returns ok with one warning" do
    Application.put_env(:open_api_spex, :cache_adapter, FailingCache)
    assert preparation_warning(Private) == "Cannot prepare #{inspect(Private)}: error RuntimeError"
  end

  defp preparation_warning(module) do
    log = capture_log([format: "$level $message\n"], fn -> assert :ok = Specs.prepare(module) end)
    assert ["warning " <> warning] = String.split(log, "\n", trim: true)
    warning
  end

  if Application.compile_env(:explorer, :chain_type) == :paxeer_x do
    test "startup provides resolved operations for the API and its forwarded routes" do
      for {module, router} <- served_routers() do
        assert_resolved_operations(module, router)
      end

      assert writes() == 0
    end

    test "both descriptions prepare without warnings and account actions reuse their entries" do
      for module <- [Public, Private] do
        previous = PersistentTermCache.get(module)

        on_exit(fn ->
          if previous, do: PersistentTermCache.put(module, previous), else: PersistentTermCache.erase(module)
        end)

        PersistentTermCache.erase(module)
        assert capture_log([level: :warning], fn -> assert :ok = Specs.prepare(module) end) == ""
        assert CountingCache.writes(module) == 1
      end

      assert_resolved_operations(Private, AccountRouter)
      assert writes() == 2
    end

    defp assert_resolved_operations(module, router) do
      assert {_, lookup} = CountingCache.get(module)

      for %{plug: controller, plug_opts: action} <- router.__routes__(),
          validates?(controller) do
        op = controller.open_api_operation(action)
        assert %Operation{} = resolved = lookup[op.operationId]
        assert lookup[{controller, action}] == resolved, "Missing operation for #{inspect(controller)}.#{action}"

        conn =
          build_conn(:get, "/", %{})
          |> PutApiSpec.call(module)
          |> Plug.Conn.merge_private(%{phoenix_controller: controller, phoenix_action: action})

        CastAndValidate.call(conn, CastAndValidate.init(json_render_error_v2: true))
      end
    end

    test "the cached documents match the route specifications" do
      for module <- served_routers() |> Enum.map(&elem(&1, 0)) |> Enum.uniq() do
        assert {spec, _} = CountingCache.get(module)
        assert spec == module.spec()
      end
    end

    defp validates?(controller) do
      {:ok, {^controller, [imports: imports]}} = :beam_lib.chunks(:code.which(controller), [:imports])
      {CastAndValidate, :call, 2} in imports
    end

    test "concurrent requests reuse the prepared operations" do
      paths = [
        "/v2/addresses/invalid",
        "/v2/addresses/invalid/counters",
        "/v2/transactions/invalid",
        "/v2/transactions/invalid/logs",
        "/v2/blocks/invalid",
        "/v2/blocks/invalid/transactions",
        "/v2/tokens/invalid",
        "/v2/smart-contracts/invalid",
        "/v2/paxeer-x/pools/invalid",
        if(Explorer.Account.enabled?(), do: "/account/v2/siwe_message", else: "/v2/tokens/invalid/holders")
      ]

      for _ <- 1..20 do
        tasks =
          Enum.map(paths, fn path ->
            Task.async(fn ->
              receive do
                :start -> build_conn() |> init_test_session(%{}) |> dispatch(ApiRouter, :get, path)
              end
            end)
          end)

        Enum.each(tasks, &send(&1.pid, :start))

        actions =
          for conn <- Task.await_many(tasks) do
            assert conn.status == 422
            {conn.private.phoenix_controller, conn.private.phoenix_action}
          end

        assert length(Enum.uniq(actions)) == 10
      end

      assert writes() == 0
    end

    test "an action without an operation keeps its response" do
      refute OptimismController.open_api_operation(:interop_message)

      for _ <- 1..20 do
        conn =
          build_conn()
          |> PutApiSpec.call(Public)
          |> Phoenix.Controller.put_format("json")
          |> dispatch(OptimismController, :get, :interop_message, %{"unique_id" => "invalid"})

        assert conn.status == 404
        assert conn.resp_body == ~s({"message":"Invalid message id or the message with such id is not found"})
        assert Plug.Conn.get_resp_header(conn, "content-type") == ["application/json; charset=utf-8"]
      end

      assert writes() == 0
    end

    defp served_routers do
      forwarded =
        for %{plug: router} <- ApiRouter.__routes__(),
            router != AccountRouter,
            Code.ensure_loaded?(router),
            function_exported?(router, :__routes__, 0),
            do: {Public, router}

      private = if Explorer.Account.enabled?(), do: [{Private, AccountRouter}], else: []
      [{Public, ApiRouter} | forwarded] ++ private
    end

    defp writes, do: CountingCache.writes(Public) + CountingCache.writes(Private)
  end
end
