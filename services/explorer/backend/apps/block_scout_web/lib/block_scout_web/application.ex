defmodule BlockScoutWeb.Application do
  @moduledoc """
  Supervises `BlockScoutWeb.Endpoint` in order to serve Web UI.
  """

  use Application
  use Utils.CompileTimeEnvHelper, disable_api?: [:block_scout_web, :disable_api?]

  alias BlockScoutWeb.{Endpoint, HealthEndpoint, RateLimit.Hammer}
  alias BlockScoutWeb.Utility.RateLimitConfigHelper
  alias Explorer

  if @disable_api? do
    def start(_type, _args) do
      opts = [strategy: :one_for_one, name: BlockScoutWeb.Supervisor, max_restarts: 1_000]

      if Application.get_env(:nft_media_handler, :standalone_media_worker?) do
        Supervisor.start_link([Supervisor.child_spec(HealthEndpoint, [])], opts)
      else
        # Endpoint must be the last child in the supervision tree
        # since it must be started after all of the other processes
        # (to be sure that application is ready to handle traffic)
        # and stopped before them for the same reason.
        # However, some processes may depend on Endpoint
        # so they need to be started after.
        base_children = [Supervisor.child_spec(Endpoint, [])]
        {first_api_children, last_api_children} = setup_and_define_children()
        all_children = first_api_children ++ base_children ++ last_api_children

        Supervisor.start_link(all_children, opts)
      end
    end
  else
    def start(_type, _args) do
      opts = [strategy: :one_for_one, name: BlockScoutWeb.Supervisor, max_restarts: 1_000]

      Logger.add_translator({BlockScoutWeb.Plug.Logger, :translate})
      :logger.add_primary_filter(:unmatched_topic, {&BlockScoutWeb.Plug.Logger.filter_topic/2, nil})
      :telemetry.attach(__MODULE__, [:phoenix, :channel_joined], &BlockScoutWeb.Plug.Logger.channel_joined/4, nil)
      RateLimitConfigHelper.store_rate_limit_config()

      if Application.get_env(:nft_media_handler, :standalone_media_worker?) do
        Supervisor.start_link([Supervisor.child_spec(HealthEndpoint, [])], opts)
      else
        # API v2 builds the entire validation schema lazily. Populate its normal
        # cache before accepting the first stats request on a new instance.
        if Application.get_env(:explorer, :chain_type) == :paxeer_x do
          %Plug.Conn{}
          |> OpenApiSpex.Plug.PutApiSpec.call(BlockScoutWeb.Specs.Public)
          |> OpenApiSpex.Plug.PutApiSpec.get_spec_and_operation_lookup()
        end

        # Endpoint must be the last child in the supervision tree
        # since it must be started after all of the other processes
        # (to be sure that application is ready to handle traffic)
        # and stopped before them for the same reason.
        # However, some processes may depend on Endpoint
        # so they need to be started after.
        base_children = [Supervisor.child_spec(Endpoint, [])]
        {first_api_children, last_api_children} = setup_and_define_children()
        all_children = first_api_children ++ base_children ++ last_api_children

        Supervisor.start_link(all_children, opts)
      end
    end
  end

  # Tell Phoenix to update the endpoint configuration
  # whenever the application is updated.
  def config_change(changed, _new, removed) do
    Endpoint.config_change(changed, removed)
    :ok
  end

  alias Indexer.Prometheus.Metrics, as: IndexerMetrics

  defp indexer_metric_worker do
    if Explorer.mode() in [:indexer, :all] do
      [{IndexerMetrics, []}]
    else
      []
    end
  end

  if @disable_api? do
    defp setup_and_define_children do
      BlockScoutWeb.Prometheus.Exporter.setup()
      {indexer_metric_worker(), []}
    end
  else
    defp setup_and_define_children do
      alias BlockScoutWeb.API.APILogger
      alias BlockScoutWeb.Counters.{BlocksIndexedCounter, InternalTransactionsIndexedCounter}
      alias BlockScoutWeb.Prometheus.{Exporter, PublicExporter}

      alias BlockScoutWeb.RealtimeEventHandlers.{
        Main,
        MainPage,
        SmartContract,
        TokenTransfer
      }

      alias BlockScoutWeb.Utility.EventHandlersMetrics
      alias Explorer.Chain.Metrics.PublicMetrics, as: PublicChainMetrics

      Exporter.setup()
      PublicExporter.setup()

      APILogger.message(
        "Current API rate limit by key #{inspect(Application.get_env(:block_scout_web, :api_rate_limit)[:limit_by_key])} reqs/sec"
      )

      APILogger.message(
        "Current API rate limit by IP #{inspect(Application.get_env(:block_scout_web, :api_rate_limit)[:limit_by_ip])} reqs/sec"
      )

      base_workers = [
        {Phoenix.PubSub, name: BlockScoutWeb.PubSub},
        {MainPage, name: MainPage},
        {Main, name: Main},
        {SmartContract, name: SmartContract},
        {TokenTransfer, name: TokenTransfer},
        {BlocksIndexedCounter, name: BlocksIndexedCounter},
        {InternalTransactionsIndexedCounter, name: InternalTransactionsIndexedCounter},
        {EventHandlersMetrics, []},
        {PublicChainMetrics, []},
        Hammer.child_for_supervisor()
      ]

      # Define workers and child supervisors to be supervised
      {
        base_workers ++ indexer_metric_worker(),
        [
          {Absinthe.Subscription, Endpoint}
        ]
      }
    end
  end
end
