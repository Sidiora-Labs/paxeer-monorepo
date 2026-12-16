defmodule BlockScoutWeb.API.V2.PaxeerX.PoolsController do
  use BlockScoutWeb, :controller
  use OpenApiSpex.ControllerSpecs
  alias Explorer.{PagingOptions}
  alias Explorer.Chain.Hash
  alias Explorer.Chain.PaxeerX.Pools
  alias BlockScoutWeb.API.V2.PaxeerX.PoolsView
  alias BlockScoutWeb.Schemas.API.V2.General
  alias OpenApiSpex.Parameter
  action_fallback(BlockScoutWeb.API.V2.FallbackController)
  plug(OpenApiSpex.Plug.CastAndValidate, json_render_error_v2: true)
  tags(["paxeer-x"])

  @id %Parameter{name: :id, in: :path, required: true, schema: General.FullHash, description: "Pool id"}
  @cursor %Parameter{name: :cursor, in: :query, schema: General.FullHash, description: "Last pool id"}
  @limit %Parameter{
    name: :limit,
    in: :query,
    schema: %Schema{type: :integer, minimum: 1, maximum: 100},
    description: "Page size, defaults to 50"
  }
  @event_cursor [
    %Parameter{name: :block_number, in: :query, schema: %Schema{type: :integer, minimum: 0}, description: "Last block"},
    %Parameter{
      name: :log_index,
      in: :query,
      schema: %Schema{type: :integer, minimum: 0},
      description: "Last log index"
    },
    %Parameter{name: :transaction_hash, in: :query, schema: General.FullHash, description: "Last transaction hash"}
  ]

  operation(:index,
    summary: "List EvoSwap pools",
    parameters: base_params() ++ [@cursor, @limit],
    responses: [
      unprocessable_entity: JsonErrorResponse.response(),
      ok:
        {"Pools", "application/json",
         paginated_response(items: Schemas.PaxeerX.Pool, next_page_params_example: %{limit: 50})}
    ]
  )

  def index(conn, params) do
    key = if params[:cursor], do: {params.cursor}, else: nil
    page = %PagingOptions{key: key, page_size: Map.get(params, :limit, 50) + 1}
    render_page(conn, Pools.list_pools(page), params, :pools)
  end

  operation(:show,
    summary: "Retrieve an EvoSwap pool",
    parameters: [@id | base_params()],
    responses: [
      unprocessable_entity: JsonErrorResponse.response(),
      ok: {"Pool", "application/json", Schemas.PaxeerX.Pool},
      not_found: Schemas.ErrorResponses.NotFoundResponse.response()
    ]
  )

  def show(conn, %{id: id}) do
    case Pools.get_pool(id) do
      nil -> {:error, :not_found}
      pool -> conn |> put_view(PoolsView) |> render(:pool, pool: pool)
    end
  end

  operation(:swaps,
    summary: "List pool swaps",
    parameters: base_params() ++ [@id, @limit] ++ @event_cursor,
    responses: [
      unprocessable_entity: JsonErrorResponse.response(),
      ok:
        {"Pool events", "application/json",
         paginated_response(items: Schemas.PaxeerX.Pool.Event, next_page_params_example: %{limit: 50})},
      not_found: Schemas.ErrorResponses.NotFoundResponse.response()
    ]
  )

  def swaps(conn, %{id: id} = params) do
    with {:ok, paging} <- event_paging(params),
         pool when not is_nil(pool) <- Pools.get_pool(id) do
      render_page(conn, Pools.list_events(id, :swaps, paging), params, :events)
    else
      nil -> {:error, :not_found}
      {:format, _} -> invalid_cursor(conn)
    end
  end

  operation(:liquidity,
    summary: "List pool liquidity",
    parameters: base_params() ++ [@id, @limit] ++ @event_cursor,
    responses: [
      unprocessable_entity: JsonErrorResponse.response(),
      ok:
        {"Pool events", "application/json",
         paginated_response(items: Schemas.PaxeerX.Pool.Event, next_page_params_example: %{limit: 50})},
      not_found: Schemas.ErrorResponses.NotFoundResponse.response()
    ]
  )

  def liquidity(conn, %{id: id} = params) do
    with {:ok, paging} <- event_paging(params),
         pool when not is_nil(pool) <- Pools.get_pool(id) do
      render_page(conn, Pools.list_events(id, :liquidity, paging), params, :events)
    else
      nil -> {:error, :not_found}
      {:format, _} -> invalid_cursor(conn)
    end
  end

  def invalid_cursor(conn) do
    conn
    |> put_status(:unprocessable_entity)
    |> json(%{
      errors: [
        %{
          title: "Invalid cursor",
          source: %{pointer: "/block_number"},
          detail: "block_number, log_index and transaction_hash must be supplied together"
        }
      ]
    })
  end

  def event_paging(params) do
    values = Enum.map([:block_number, :log_index, :transaction_hash], &Map.get(params, &1))
    paging = %PagingOptions{page_size: Map.get(params, :limit, 50) + 1}

    case values do
      [nil, nil, nil] ->
        {:ok, paging}

      [number, index, hash]
      when is_integer(number) and number >= 0 and is_integer(index) and index >= 0 and is_binary(hash) ->
        case Hash.Full.cast(hash) do
          {:ok, hash} -> {:ok, %{paging | key: {number, index, hash}}}
          _ -> {:format, params}
        end

      _ ->
        {:format, params}
    end
  end

  def page(rows, params, kind) do
    limit = Map.get(params, :limit, 50)
    {items, rest} = Enum.split(rows, limit)

    next =
      if rest == [] do
        nil
      else
        last = List.last(items)

        if kind == :pools do
          %{cursor: to_string(last.id), limit: limit}
        else
          %{
            block_number: last.block_number,
            log_index: last.log_index,
            transaction_hash: to_string(last.transaction_hash),
            limit: limit
          }
        end
      end

    %{items: items, next_page_params: next}
  end

  defp render_page(conn, rows, params, kind) do
    conn |> put_view(PoolsView) |> render(kind, page(rows, params, kind))
  end
end
