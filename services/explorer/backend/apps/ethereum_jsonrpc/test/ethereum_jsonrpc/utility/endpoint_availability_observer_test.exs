defmodule EthereumJSONRPC.Utility.EndpointAvailabilityObserverTest do
  use ExUnit.Case, async: false

  import ExUnit.CaptureLog

  alias EthereumJSONRPC.Utility.EndpointAvailabilityObserver

  @options [
    urls: ["http://observer-http-1", "http://observer-http-2"],
    trace_urls: ["http://observer-trace-1", "http://observer-trace-2"],
    eth_call_urls: ["http://observer-eth-call-1", "http://observer-eth-call-2"]
  ]

  setup do
    EndpointAvailabilityObserver.start_link([])

    level = Logger.level()
    Logger.configure(level: :info)
    on_exit(fn -> Logger.configure(level: level) end)

    {:ok, observer: Process.whereis(EndpointAvailabilityObserver)}
  end

  for {url_type, url} <- [
        http: "http://observer-http-2",
        trace: "http://observer-trace-2",
        eth_call: "http://observer-eth-call-2"
      ] do
    test "an unavailable #{url_type} endpoint is logged by its position and comes back", %{observer: observer} do
      arguments = [transport_options: @options]

      log = capture_log(fn -> make_unavailable(unquote(url), arguments, unquote(url_type)) end)

      assert log =~ "endpoint #{unquote(url_type)}[2] is unavailable"
      refute log =~ "observer-"

      log = capture_log(fn -> make_available(unquote(url), arguments, unquote(url_type)) end)

      assert log =~ "endpoint #{unquote(url_type)} is available now"
      refute log =~ "observer-"
      assert Process.whereis(EndpointAvailabilityObserver) == observer
    end
  end

  test "an endpoint outside the configured list is logged by its type", %{observer: observer} do
    arguments = [transport_options: [urls: ["http://observer-http-1"]]]

    log =
      capture_log(fn ->
        make_unavailable("http://observer-trace-3", arguments, :trace)
        make_available("http://observer-trace-3", arguments, :trace)
      end)

    assert log =~ "endpoint trace is unavailable"
    assert log =~ "endpoint trace is available now"
    refute log =~ "observer-"
    assert Process.whereis(EndpointAvailabilityObserver) == observer
  end

  defp make_unavailable(url, arguments, url_type) do
    Enum.each(1..3, fn _ -> EndpointAvailabilityObserver.inc_error_count(url, arguments, url_type) end)
    assert EndpointAvailabilityObserver.check_endpoint(url, url_type) == :unavailable
  end

  defp make_available(url, arguments, url_type) do
    EndpointAvailabilityObserver.enable_endpoint(url, url_type, arguments)
    assert EndpointAvailabilityObserver.check_endpoint(url, url_type) == :ok
  end
end
