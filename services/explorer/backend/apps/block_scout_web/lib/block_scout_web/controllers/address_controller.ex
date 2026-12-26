defmodule BlockScoutWeb.AddressController do
  use BlockScoutWeb, :controller
  use Utils.CompileTimeEnvHelper, chain_type: [:explorer, :chain_type]

  import BlockScoutWeb.Account.AuthController, only: [current_user: 1]

  import BlockScoutWeb.Chain, only: [paging_options: 1, next_page_params: 3, split_list_by_page: 1]

  import BlockScoutWeb.Models.GetAddressTags, only: [get_address_tags: 2]

  alias BlockScoutWeb.{
    AccessHelper,
    AddressTransactionController,
    AddressView,
    Controller,
    LayoutView
  }

  alias Explorer.{Chain, Market}
  alias Explorer.Chain.{Address, Wei}
  alias Explorer.Chain.Address.Counters
  alias Explorer.Chain.Cache.Counters.AddressesCount
  alias Indexer.Fetcher.OnDemand.CoinBalance, as: CoinBalanceOnDemand
  alias Indexer.Fetcher.OnDemand.ContractCode, as: ContractCodeOnDemand
  alias Phoenix.View

  case @chain_type do
    :filecoin ->
      @contract_address_preloads [
        :smart_contract,
        [contract_creation_internal_transaction: :from_address],
        [contract_creation_transaction: :from_address]
      ]

    _ ->
      @contract_address_preloads [
        :smart_contract,
        :contract_creation_internal_transaction,
        :contract_creation_transaction
      ]
  end

  @api_true [api?: true]

  def index(conn, %{"type" => "JSON"} = params) do
    with {:ok, items_count} <- parse_items_count(Map.get(params, "items_count", "0")) do
      addresses =
        params
        |> paging_options()
        |> Address.list_top_addresses()

      {addresses_page, next_page} = split_list_by_page(addresses)

      next_page_path =
        case next_page_params(next_page, addresses_page, params) do
          nil ->
            nil

          next_page_params ->
            address_path(
              conn,
              :index,
              Map.delete(next_page_params, "type")
            )
        end

      exchange_rate = Market.get_coin_exchange_rate()
      total_supply = Chain.total_supply()

      items =
        addresses_page
        |> Enum.with_index(1)
        |> Enum.map(fn {address, index} ->
          View.render_to_string(
            AddressView,
            "_tile.html",
            address: address,
            index: items_count + index,
            exchange_rate: exchange_rate,
            total_supply: total_supply,
            transaction_count: address.transactions_count
          )
        end)

      json(
        conn,
        %{
          items: items,
          next_page_path: next_page_path
        }
      )
    else
      {:error, _} -> unprocessable_entity(conn)
    end
  end

  def index(conn, _params) do
    total_supply = Chain.total_supply()

    render(conn, "index.html",
      current_path: Controller.current_full_path(conn),
      address_count: AddressesCount.fetch(),
      total_supply: total_supply
    )
  end

  defp parse_items_count(value) when is_binary(value), do: Explorer.Helper.safe_parse_non_negative_integer(value)
  defp parse_items_count(_), do: {:error, :invalid_integer}

  def show(conn, %{"id" => address_hash_string, "type" => "JSON"} = params) do
    AddressTransactionController.index(conn, Map.put(params, "address_id", address_hash_string))
  end

  def show(conn, %{"id" => address_hash_string} = params) do
    with "0x" <> _ <- address_hash_string,
         {:ok, valid} <- Chain.Hash.Address.validate(address_hash_string),
         {:ok, hash} <- Chain.string_to_address_hash(valid),
         base <- LayoutView.webapp_url(conn),
         %URI{scheme: scheme, host: host, userinfo: nil} when scheme in ["http", "https"] and is_binary(host) <-
           URI.parse(base),
         false <- String.downcase(host) == String.downcase(conn.host) do
      redirect(conn, external: String.trim_trailing(base, "/") <> "/address/" <> to_string(hash))
    else
      _ -> show_address(conn, params)
    end
  end

  defp show_address(conn, %{"id" => address_hash_string} = params) do
    ip = AccessHelper.conn_to_ip_string(conn)

    with {:ok, address_hash} <- Chain.string_to_address_hash(address_hash_string),
         {:ok, address} <- Chain.hash_to_address(address_hash),
         {:ok, false} <- AccessHelper.restricted_access?(address_hash_string, params) do
      fully_preloaded_address =
        Address.maybe_preload_smart_contract_associations(address, @contract_address_preloads, @api_true)

      ContractCodeOnDemand.trigger_fetch(ip, fully_preloaded_address)

      render(
        conn,
        "_show_address_transactions.html",
        address: address,
        coin_balance_status: CoinBalanceOnDemand.trigger_fetch(ip, address),
        exchange_rate: Market.get_coin_exchange_rate(),
        filter: params["filter"],
        counters_path: address_path(conn, :address_counters, %{"id" => address_hash_string}),
        current_path: Controller.current_full_path(conn),
        tags: get_address_tags(address_hash, current_user(conn))
      )
    else
      :error ->
        unprocessable_entity(conn)

      {:restricted_access, _} ->
        not_found(conn)

      {:error, :not_found} ->
        {:ok, address_hash} = Chain.string_to_address_hash(address_hash_string)

        address = %Chain.Address{
          hash: address_hash,
          smart_contract: nil,
          token: nil,
          fetched_coin_balance: %Wei{value: Decimal.new(0)}
        }

        case Chain.Hash.Address.validate(address_hash_string) do
          {:ok, _} ->
            ContractCodeOnDemand.trigger_fetch(ip, address)

            render(
              conn,
              "_show_address_transactions.html",
              address: address,
              coin_balance_status: CoinBalanceOnDemand.trigger_fetch(ip, address),
              exchange_rate: Market.get_coin_exchange_rate(),
              filter: params["filter"],
              counters_path: address_path(conn, :address_counters, %{"id" => address_hash_string}),
              current_path: Controller.current_full_path(conn),
              tags: get_address_tags(address_hash, current_user(conn))
            )

          _ ->
            not_found(conn)
        end
    end
  end

  def address_counters(conn, %{"id" => address_hash_string}) do
    with {:ok, address_hash} <- Chain.string_to_address_hash(address_hash_string),
         {:ok, address} <- Chain.hash_to_address(address_hash) do
      {validation_count} = Counters.address_counters(address)

      transactions_from_db = address.transactions_count || 0
      token_transfers_from_db = address.token_transfers_count || 0
      address_gas_usage_from_db = address.gas_used || 0

      json(conn, %{
        transaction_count: transactions_from_db,
        token_transfer_count: token_transfers_from_db,
        gas_usage_count: address_gas_usage_from_db,
        validation_count: validation_count
      })
    else
      _ ->
        json(conn, %{
          transaction_count: 0,
          token_transfer_count: 0,
          gas_usage_count: 0,
          validation_count: 0
        })
    end
  end
end
