import Config

config :indexer,
  json_rpc_named_arguments: [
    transport: EthereumJSONRPC.Mox,
    transport_options: [],
    variant: EthereumJSONRPC.PaxeerX
  ]

config :indexer, Indexer.Fetcher.PaxeerX.PoolEvents,
  manager: System.get_env("EVOSWAP_POOL_MANAGER"),
  start_block: 0,
  batch_size: 100,
  interval: 5_000,
  disabled?: true
