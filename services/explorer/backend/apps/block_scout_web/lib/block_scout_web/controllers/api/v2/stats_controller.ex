defmodule BlockScoutWeb.API.V2.StatsController do
  use BlockScoutWeb, :controller
  use OpenApiSpex.ControllerSpecs

  use Utils.CompileTimeEnvHelper,
    chain_type: [:explorer, :chain_type],
    chain_identity: [:explorer, :chain_identity]

  import BlockScoutWeb.PagingHelper, only: [hot_smart_contracts_sorting: 1, delete_items_count_from_next_page_params: 1]

  import BlockScoutWeb.Chain,
    only: [
      hot_smart_contracts_paging_options: 1,
      split_list_by_page: 1,
      next_page_params: 5,
      fetch_scam_token_toggle: 2
    ]

  import Explorer.MicroserviceInterfaces.Metadata, only: [maybe_preload_metadata: 1]

  alias OpenApiSpex.Schema

  alias BlockScoutWeb.API.V2.Helper
  alias BlockScoutWeb.Chain.MarketHistoryChartController
  alias Explorer.{Chain, Market}
  alias Explorer.Chain.Cache.Counters.{AddressesCount, AverageBlockTime, GasUsageSum, TransactionsCount}
  alias Explorer.Chain.Cache.GasPriceOracle
  alias Explorer.Chain.PaxeerX.PriceFeed
  alias Explorer.Chain.Supply.RSK
  alias Explorer.Chain.Transaction.History.{TodayStats, TransactionStats}
  alias Explorer.Stats.HotSmartContracts
  alias Plug.Conn
  alias Timex.Duration

  plug(OpenApiSpex.Plug.CastAndValidate, json_render_error_v2: true)

  tags(["stats"])

  @api_true [api?: true]

  operation :stats,
    summary: "Retrieve blockchain network statistics and metrics",
    description:
      "Retrieves blockchain network statistics including total blocks, transactions, addresses, average block time, market data, and network utilization.",
    parameters: base_params(),
    responses: [
      ok: {"Blockchain network statistics.", "application/json", Schemas.Stats.Response},
      unprocessable_entity: JsonErrorResponse.response()
    ]

  @doc """
  Returns current indexing progress, chain stats and market data used on the UI.
  """
  @spec stats(Plug.Conn.t(), map()) :: Plug.Conn.t()
  def stats(conn, _params) do
    market_cap_type =
      case Application.get_env(:explorer, :supply) do
        RSK ->
          RSK

        _ ->
          :standard
      end

    exchange_rate = Market.get_coin_exchange_rate()
    secondary_coin_exchange_rate = Market.get_secondary_coin_exchange_rate()

    today =
      if @chain_type == :paxeer_x do
        TodayStats.current()
      else
        [row | _] = Helper.get_transaction_stats()

        %{
          transactions: row.number_of_transactions,
          evm_transactions: row.number_of_transactions,
          price_submissions: 0,
          gas_used: row.gas_used
        }
      end

    total_evm = TransactionsCount.get()
    total_submissions = PriceFeed.total_update_count()

    gas_prices =
      case GasPriceOracle.get_gas_prices() do
        {:ok, gas_prices} when is_map(gas_prices) and is_nil(exchange_rate.fiat_value) ->
          Map.new(gas_prices, fn {tier, estimate} ->
            {tier, estimate && Map.put(estimate, :fiat_price, nil)}
          end)

        {:ok, gas_prices} ->
          gas_prices

        _ ->
          nil
      end

    coin_price_change = price_change_percentage(exchange_rate, false)
    secondary_coin_price_change = price_change_percentage(secondary_coin_exchange_rate, true)

    gas_price = Application.get_env(:block_scout_web, :gas_price)

    json(
      conn,
      %{
        "total_blocks" => Chain.block_height() |> to_string(),
        "total_addresses" => AddressesCount.fetch() |> to_string(),
        "total_transactions" => to_string(total_evm + total_submissions),
        "total_evm_transactions" => to_string(total_evm),
        "total_price_submissions" => to_string(total_submissions),
        "average_block_time" => AverageBlockTime.average_block_time() |> Duration.to_milliseconds(),
        "coin_image" => exchange_rate.image_url,
        "secondary_coin_image" => secondary_coin_exchange_rate.image_url,
        "coin_price" => exchange_rate.fiat_value,
        "coin_price_change_percentage" => coin_price_change,
        "secondary_coin_price" => secondary_coin_exchange_rate.fiat_value,
        "secondary_coin_market_cap" => secondary_coin_exchange_rate.market_cap,
        "secondary_coin_price_change_percentage" => secondary_coin_price_change,
        "total_gas_used" => GasUsageSum.total() |> to_string(),
        "transactions_today" => stringify_or_nil(today.transactions),
        "evm_transactions_today" => stringify_or_nil(today.evm_transactions),
        "price_submissions_today" => stringify_or_nil(today.price_submissions),
        "gas_used_today" => today.gas_used,
        "gas_prices" => gas_prices,
        "gas_prices_update_in" => GasPriceOracle.update_in(),
        "gas_price_updated_at" => GasPriceOracle.get_updated_at(),
        "static_gas_price" => gas_price,
        "market_cap" => Helper.market_cap(market_cap_type, exchange_rate),
        "tvl" => exchange_rate.tvl,
        "network_utilization_percentage" => network_utilization_percentage()
      }
      |> add_chain_type_fields()
      |> add_chain_identity_fields()
      |> backward_compatibility(conn)
    )
  end

  defp stringify_or_nil(nil), do: nil
  defp stringify_or_nil(value), do: to_string(value)

  defp price_change_percentage(exchange_rate, secondary_coin?) do
    case Market.fetch_recent_history(secondary_coin?) do
      [_today, yesterday | _] ->
        if exchange_rate.fiat_value && yesterday.closing_price && !Decimal.equal?(yesterday.closing_price, 0) do
          exchange_rate.fiat_value
          |> Decimal.div(yesterday.closing_price)
          |> Decimal.sub(1)
          |> Decimal.mult(100)
          |> Decimal.to_float()
          |> Float.ceil(2)
        end

      _ ->
        nil
    end
  end

  defp network_utilization_percentage do
    {gas_used, gas_limit} =
      Enum.reduce(Chain.list_blocks(), {Decimal.new(0), Decimal.new(0)}, fn block, {gas_used, gas_limit} ->
        {Decimal.add(gas_used, block.gas_used), Decimal.add(gas_limit, block.gas_limit)}
      end)

    if Decimal.compare(gas_limit, 0) == :eq,
      do: 0,
      else: gas_used |> Decimal.div(gas_limit) |> Decimal.mult(100) |> Decimal.to_float()
  end

  operation :transactions_chart,
    summary: "Get daily transaction counts",
    description: "Retrieves time series data of daily transaction counts for rendering charts.",
    parameters: base_params(),
    responses: [
      ok:
        {"Time series data for transaction count charts.", "application/json",
         %Schema{
           type: :object,
           properties: %{
             chart_data: %Schema{
               type: :array,
               items: %Schema{
                 type: :object,
                 required: [:date, :transactions_count, :evm_transactions_count, :price_submissions_count],
                 properties: %{
                   date: %Schema{type: :string, format: :date, description: "UTC date of the daily counts."},
                   transactions_count: %Schema{type: :integer, description: "All transactions on the date."},
                   evm_transactions_count: %Schema{
                     type: :integer,
                     nullable: true,
                     description: "EVM transactions, when known."
                   },
                   price_submissions_count: %Schema{
                     type: :integer,
                     nullable: true,
                     description: "Native price submissions, when known."
                   }
                 }
               }
             }
           }
         }},
      unprocessable_entity: JsonErrorResponse.response()
    ]

  @doc """
  Returns transaction counts by date chart.
  """
  @spec transactions_chart(Plug.Conn.t(), map()) :: Plug.Conn.t()
  def transactions_chart(conn, _params) do
    [{:history_size, history_size}] =
      Application.get_env(:block_scout_web, BlockScoutWeb.Chain.TransactionHistoryChartController, [{:history_size, 30}])

    today = Date.utc_today()
    latest = Date.add(today, -1)
    earliest = Date.add(latest, -1 * history_size)

    date_range = TransactionStats.by_date_range(earliest, latest, @api_true)

    transaction_history_data =
      date_range
      |> Enum.map(fn row ->
        price_count = row.price_submissions_count

        evm_count =
          if is_integer(price_count) and is_integer(row.number_of_transactions),
            do: row.number_of_transactions - price_count

        %{
          date: row.date,
          transactions_count: row.number_of_transactions,
          evm_transactions_count: evm_count,
          price_submissions_count: price_count
        }
      end)

    json(conn, %{
      chart_data: transaction_history_data
    })
  end

  operation :market_chart,
    summary: "Get daily closing price and market cap for native coin",
    description:
      "Retrieves time series data of market information (daily closing price, market cap) for rendering charts.",
    parameters: base_params(),
    responses: [
      ok:
        {"Time series data for market charts and available token supply.", "application/json",
         %Schema{
           type: :object,
           properties: %{
             chart_data: %Schema{type: :array, items: %Schema{type: :object}},
             available_supply: %Schema{anyOf: [Schemas.General.FloatString, %Schema{type: :integer}]}
           }
         }},
      unprocessable_entity: JsonErrorResponse.response()
    ]

  @doc """
  Returns market history (price, market cap, tvl) for charting.
  """
  @spec market_chart(Plug.Conn.t(), map()) :: Plug.Conn.t()
  def market_chart(conn, _params) do
    exchange_rate = Market.get_coin_exchange_rate()

    recent_market_history = Market.fetch_recent_history()
    current_total_supply = MarketHistoryChartController.available_supply(Chain.supply_for_days(), exchange_rate)

    price_history_data =
      recent_market_history
      |> MarketHistoryChartController.update_closing_price(exchange_rate)
      |> Enum.map(fn day -> Map.take(day, [:closing_price, :market_cap, :tvl, :date]) end)

    market_history_data =
      MarketHistoryChartController.encode_market_history_data(price_history_data, current_total_supply)

    json(conn, %{
      chart_data: market_history_data,
      # todo: remove when new frontend is ready to use data from chart_data property only
      available_supply: current_total_supply || 0
    })
  end

  operation :secondary_coin_market_chart,
    summary: "Secondary coin market history chart data",
    description: "Returns market history for the secondary coin used for charting.",
    parameters: base_params(),
    responses: [
      ok:
        {"Secondary coin market chart data.", "application/json",
         %Schema{type: :object, properties: %{chart_data: %Schema{type: :array, items: %Schema{type: :object}}}}},
      unprocessable_entity: JsonErrorResponse.response()
    ]

  @doc """
  Returns market history for the secondary coin used for charting.
  """
  @spec secondary_coin_market_chart(Plug.Conn.t(), map()) :: Plug.Conn.t()
  def secondary_coin_market_chart(conn, _params) do
    recent_market_history = Market.fetch_recent_history(true)

    render(conn, :secondary_coin_market_chart, %{history: recent_market_history})
  end

  operation :hot_smart_contracts,
    summary: "Retrieve hot smart-contracts",
    description: "Retrieves paginated list of hot smart-contracts",
    parameters:
      base_params() ++
        [sort_param(["transactions_count", "total_gas_used"]), order_param(), hot_smart_contracts_scale_param()] ++
        define_paging_params([
          "transactions_count_positive",
          "total_gas_used",
          "contract_address_hash_not_nullable",
          "items_count"
        ]),
    responses: [
      ok:
        {"Paginated list of hot smart-contracts.", "application/json",
         paginated_response(
           items: Schemas.Stats.HotContract,
           next_page_params_example: %{
             "transactions_count" => 100,
             "total_gas_used" => "100",
             "contract_address_hash" => "0x01a2A10583675E0e5dF52DE1b62734109201477a",
             "items_count" => 50
           }
         )},
      unprocessable_entity: JsonErrorResponse.response(),
      forbidden: ForbiddenResponse.response()
    ]

  @spec hot_smart_contracts(Plug.Conn.t(), map()) :: Plug.Conn.t()
  def hot_smart_contracts(conn, %{scale: scale} = params) do
    options =
      params
      |> hot_smart_contracts_paging_options()
      |> Keyword.merge(hot_smart_contracts_sorting(params))
      |> Keyword.merge(@api_true)
      |> fetch_scam_token_toggle(conn)

    {hot_smart_contracts, next_page} =
      scale
      |> HotSmartContracts.paginated(options)
      |> case do
        {:error, :not_found} -> []
        hot_smart_contracts -> hot_smart_contracts
      end
      |> split_list_by_page()

    next_page_params =
      next_page
      |> next_page_params(hot_smart_contracts, params, false, &hot_smart_contracts_paging_params/1)
      |> delete_items_count_from_next_page_params()

    conn
    |> put_status(200)
    |> render(:hot_smart_contracts, %{
      hot_smart_contracts: hot_smart_contracts |> maybe_preload_metadata(),
      next_page_params: next_page_params
    })
  end

  defp backward_compatibility(response, conn) do
    case Conn.get_req_header(conn, "updated-gas-oracle") do
      ["true"] ->
        response

      _ ->
        response
        |> Map.update("gas_prices", nil, fn
          gas_prices ->
            %{slow: gas_prices[:slow][:price], average: gas_prices[:average][:price], fast: gas_prices[:fast][:price]}
        end)
    end
  end

  case @chain_type do
    :rsk ->
      defp add_chain_type_fields(response) do
        alias Explorer.Chain.Cache.Counters.Rootstock.LockedBTCCount

        case LockedBTCCount.get_locked_value() do
          rootstock_locked_btc when not is_nil(rootstock_locked_btc) ->
            response |> Map.put("rootstock_locked_btc", rootstock_locked_btc)

          _ ->
            response
        end
      end

    :optimism ->
      defp add_chain_type_fields(response) do
        import Explorer.Chain.Cache.Counters.Optimism.LastOutputRootSizeCount, only: [fetch: 1]
        response |> Map.put("last_output_root_size", fetch(@api_true))
      end

    _ ->
      defp add_chain_type_fields(response), do: response
  end

  case @chain_identity do
    {:optimism, :celo} ->
      defp add_chain_identity_fields(response) do
        alias Explorer.Chain.Cache.CeloEpochs
        response |> Map.put("celo", %{"epoch_number" => CeloEpochs.last_block_epoch_number()})
      end

    _ ->
      defp add_chain_identity_fields(response), do: response
  end

  defp hot_smart_contracts_paging_params(hot_contract) do
    %{
      contract_address_hash: hot_contract.contract_address_hash,
      transactions_count: hot_contract.transactions_count,
      total_gas_used: hot_contract.total_gas_used
    }
  end
end
