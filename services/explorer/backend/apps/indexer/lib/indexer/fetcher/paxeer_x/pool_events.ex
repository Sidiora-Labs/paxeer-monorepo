defmodule Indexer.Fetcher.PaxeerX.PoolEvents do
  @moduledoc "Scans consensus blocks by hash and imports EvoSwap events atomically."
  use GenServer
  require Logger
  alias Explorer.Chain.PaxeerX.Pools
  alias Indexer.Transform.PaxeerXPoolLogs

  def start_link(options \\ []) do
    config = Keyword.merge(Application.get_env(:indexer, __MODULE__, []), options)

    if config[:disabled?] or is_nil(config[:manager]) do
      :ignore
    else
      GenServer.start_link(__MODULE__, config, name: Keyword.get(config, :name, __MODULE__))
    end
  end

  @impl true
  def init(config) do
    send(self(), :scan)
    {:ok, config}
  end

  @impl true
  def handle_info(:scan, config) do
    case scan_pending(config) do
      {:ok, _} -> :ok
      {:error, reason} -> Logger.warning("Pool event scan failed: #{inspect(reason)}")
    end

    Process.send_after(self(), :scan, Keyword.get(config, :interval, 5_000))
    {:noreply, config}
  end

  def scan_pending(config) do
    Pools.unscanned_blocks(
      Keyword.get(config, :start_block, 0),
      config[:manager],
      Keyword.get(config, :batch_size, 100)
    )
    |> Enum.reduce_while({:ok, 0}, fn block, {:ok, count} ->
      case scan_block(block, config) do
        {:ok, _} -> {:cont, {:ok, count + 1}}
        error -> {:halt, error}
      end
    end)
  end

  def scan_block(block, config) do
    rpc = config[:json_rpc_named_arguments] || Application.get_env(:indexer, :json_rpc_named_arguments)

    request =
      EthereumJSONRPC.request(%{
        id: 0,
        method: "eth_getLogs",
        params: [
          %{blockHash: to_string(block.hash), address: [config[:manager], PaxeerXPoolLogs.precompile()]}
        ]
      })

    with {:ok, logs} when is_list(logs) <- EthereumJSONRPC.json_rpc(request, rpc),
         true <-
           Enum.all?(
             logs,
             &(String.downcase(&1["blockHash"] || "") == to_string(block.hash) and
                 &1["blockNumber"] == EthereumJSONRPC.integer_to_quantity(block.number))
           ),
         {:ok, rows} <- PaxeerXPoolLogs.parse(logs, config[:manager]) do
      Pools.replace_block(block, rows, config[:manager])
    else
      false -> {:error, :wrong_block}
      {:ok, _} -> {:error, :malformed_response}
      error -> error
    end
  end
end
