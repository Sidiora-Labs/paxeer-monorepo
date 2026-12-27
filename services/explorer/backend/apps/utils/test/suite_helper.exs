defmodule Backend.TestSuite do
  @moduledoc false

  @subscribers [
    BlockScoutWeb.RealtimeEventHandlers.Main,
    BlockScoutWeb.RealtimeEventHandlers.MainPage,
    BlockScoutWeb.RealtimeEventHandlers.SmartContract,
    BlockScoutWeb.RealtimeEventHandlers.TokenTransfer
  ]
  @metrics [Indexer.Prometheus.Metrics, Explorer.Chain.Metrics.PublicMetrics]

  # Start the endpoint after the data case has shared its sandbox. Application
  # subscribers would otherwise consume events across unrelated transactions.
  def start_web_for_explorer(_context) do
    {:ok, _} = Application.ensure_all_started(:block_scout_web)
    stop_web_workers()
  end

  def stop_web_workers do
    supervisor = BlockScoutWeb.Supervisor

    if Process.whereis(supervisor) do
      for {id, pid, _, _} <- Supervisor.which_children(supervisor),
          is_pid(pid),
          id in @subscribers or id in @metrics do
        # The initial metrics message joins its query tasks before replying.
        if id in @metrics, do: :sys.get_state(pid, :infinity)
        :ok = Supervisor.terminate_child(supervisor, id)

        if id in @subscribers do
          ExUnit.after_suite(fn _ -> {:ok, _} = Supervisor.restart_child(supervisor, id) end)
        end
      end
    end

    :ok
  end

  def stop_background_pollers do
    for {supervisor, pollers} <- [
          {Explorer.Supervisor,
           [
             Explorer.Chain.Health.Monitor,
             Explorer.Chain.PaxeerX.Capabilities,
             Explorer.Chain.Cache.MinMissingBlockNumber,
             Explorer.ChainSpec.GenesisData,
             Explorer.Utility.ReplicaAccessibilityManager
           ]},
          {EthereumJSONRPC.Supervisor, [EthereumJSONRPC.Utility.EndpointAvailabilityChecker]}
        ],
        Process.whereis(supervisor) != nil,
        {id, _pid, _type, _modules} <- Supervisor.which_children(supervisor),
        id in pollers do
      :ok = Supervisor.terminate_child(supervisor, id)
    end

    :ok
  end

  def restore_configuration_after_suite do
    configuration = Keyword.take(ExUnit.configuration(), [:formatters, :max_cases, :after_suite])

    settings =
      for {application, key} <- [{:junit_formatter, :report_dir}, {:wallaby, :base_url}] do
        {application, key, Application.fetch_env(application, key)}
      end

    ExUnit.after_suite(fn _result ->
      ExUnit.configure(configuration)

      for {application, key, setting} <- settings do
        case setting do
          {:ok, value} -> Application.put_env(application, key, value)
          :error -> Application.delete_env(application, key)
        end
      end
    end)
  end
end
