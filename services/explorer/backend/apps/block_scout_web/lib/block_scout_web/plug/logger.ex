defmodule BlockScoutWeb.Plug.Logger do
  @moduledoc """
  Logs one response per request. The endpoint starts the timer before routing
  and each router pipeline can select its own application for file logging.
  """

  require Logger
  alias Plug.Conn
  @behaviour Plug

  @impl true
  def init(opts), do: opts

  @impl true
  def call(%{private: %{request_log: _}} = conn, opts), do: Conn.put_private(conn, :request_log, opts)

  def call(conn, opts) do
    start = System.monotonic_time()
    %{method: method, path_info: path, host: host} = conn

    conn
    |> Conn.put_private(:request_log, opts)
    |> Conn.register_before_send(fn response ->
      diff = System.convert_time_unit(System.monotonic_time() - start, :native, :microsecond)
      status = Integer.to_string(response.status)
      opts = response.private.request_log
      endpoint = pattern(method, path, host)

      Logger.log(
        Keyword.get(opts, :log, :info),
        fn -> ["Sent ", status, " in ", formatted_diff(diff), " on ", method, " ", endpoint] end,
        Keyword.merge([duration: diff, status: status, unit: "microsecond", endpoint: endpoint, method: method], opts)
      )

      response
    end)
  end

  defp formatted_diff(diff) when diff > 1000, do: [diff |> div(1000) |> Integer.to_string(), "ms"]
  defp formatted_diff(diff), do: [Integer.to_string(diff), "µs"]

  # Phoenix forwards only static prefixes. Build the label entirely from
  # router metadata, including when a pipeline halts before the controller.
  defp pattern(method, path, host) do
    route(BlockScoutWeb.Router, method, Enum.map(path, &URI.decode/1), host, "")
  rescue
    ArgumentError -> "unmatched"
  end

  defp route(router, method, path, host, prefix) do
    case Phoenix.Router.route_info(router, method, path, host) do
      :error ->
        "unmatched"

      %{plug: BlockScoutWeb.PageNotFoundController} ->
        "unmatched"

      %{plug_opts: :unknown_action} ->
        "unmatched"

      %{route: pattern, plug: plug} ->
        label = prefix <> String.trim_trailing(pattern, "/")
        rest = Enum.drop(path, length(String.split(pattern, "/", trim: true)))

        cond do
          Code.ensure_loaded?(plug) and function_exported?(plug, :__routes__, 0) ->
            route(plug, method, rest, host, label)

          plug in [RPCTranslatorForwarder, BlockScoutWeb.API.RPC.RPCTranslator] and rest != [] ->
            "unmatched"

          label == "" ->
            "/"

          true ->
            label
        end
    end
  end

  # The default Cowboy translator prints the request target, exception
  # arguments and conn metadata. Match both stream error formats first.
  @doc false
  def translate(_, :error, :format, {~c"Ranch listener" ++ _, [_, _, _, _, {reason, _stack}]}),
    do: crash(reason)

  def translate(_, :error, :format, {~c"Ranch listener" ++ _, [_, _, _, _, reason, _stack]}),
    do: crash(reason)

  def translate(_, _, _, _), do: :none

  defp crash({reason, {BlockScoutWeb.Endpoint, :call, [%Conn{} = conn, _]}}) do
    type =
      case reason do
        {%{__exception__: true, __struct__: module}, _} -> inspect(module)
        _ -> "exit"
      end

    {:ok,
     ["Request process terminated (", type, ") on ", conn.method, " ", pattern(conn.method, conn.path_info, conn.host)]}
  end

  defp crash(_), do: :none

  # Unmatched joins bypass channel telemetry and Phoenix logs the topic directly.
  @doc false
  def filter_topic(%{level: :warning, meta: %{mfa: {Phoenix.Socket, :handle_in, 4}}} = event, _) do
    %{event | msg: {:string, "Ignoring unmatched topic"}}
  end

  def filter_topic(_, _), do: :ignore

  @doc false
  def channel_joined(_, %{duration: duration}, %{socket: socket, result: result}, _) do
    diff = System.convert_time_unit(duration, :native, :microsecond)
    status = if result == :ok, do: 200, else: 403
    Logger.info(["Sent ", to_string(status), " in ", formatted_diff(diff), " on JOIN ", inspect(socket.channel)])
  end
end
