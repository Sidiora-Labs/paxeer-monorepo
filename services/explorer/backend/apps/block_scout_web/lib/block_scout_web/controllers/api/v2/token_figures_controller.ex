defmodule BlockScoutWeb.API.V2.TokenFiguresController do
  use BlockScoutWeb, :controller
  use OpenApiSpex.ControllerSpecs
  alias Explorer.Market.TokenFigures
  alias OpenApiSpex.Parameter
  alias BlockScoutWeb.Schemas.API.V2.ErrorResponses.NotFoundResponse

  action_fallback(BlockScoutWeb.API.V2.FallbackController)
  plug(OpenApiSpex.Plug.CastAndValidate, json_render_error_v2: true)
  tags(["tokens"])

  @address %Parameter{
    name: :address_hash_param,
    in: :path,
    required: true,
    schema: %Schema{type: :string, pattern: "^(native|0[xX][0-9a-fA-F]{40})$"},
    description: "Token contract address in either case or native for PAX."
  }
  @fields %{
    address: %Schema{type: :string, description: "Token contract address or native for PAX."},
    verified: %Schema{
      type: :boolean,
      nullable: true,
      description: "Whether contract code is verified. Null for native or unknown status."
    },
    hours_24h: %Schema{
      type: :integer,
      minimum: 0,
      maximum: 24,
      nullable: true,
      description:
        "Full UTC hours with their own candle in the previous 24 completed hours. Null outside PAX and SID or without hourly data read in the last 15 minutes."
    },
    price_source: %Schema{
      type: :string,
      nullable: true,
      description: "Current USD quote provider, launchpad or chainflow. Null without a fresh quote."
    }
  }
  @counts %{
    decimals: "Token decimal places, null if not indexed.",
    holders: "Current holder count, null for native or if not counted.",
    trades_24h: "Launchpad trades in 24 hours, null without a current pool index.",
    created_at: "Pool creation or contract creation time in Unix seconds, null if unknown.",
    observed_at: "Unix seconds when the explorer last received a usable price. Null without a current price.",
    source_observed_at:
      "Price timestamp in Unix seconds supplied by the price service. Null if absent, expired or from a launchpad pool.",
    price_1h_ago_at: "End of the minute candle in Unix seconds. Null exactly when price_1h_ago_usd is null.",
    updated_at: "Source observation time in Unix seconds with receipt time as fallback. Null without a quote."
  }
  @amounts %{
    name: "Explorer name, null if unknown.",
    symbol: "Explorer ticker, null if unknown.",
    icon_url: "Explorer icon, null if unavailable.",
    price_usd: "Current USD price per coin, null for unsupported quotes or expired data.",
    price_1h_ago_usd:
      "USD close of the last minute candle ending at or before one hour ago, used for change_1h. Null outside PAX and SID, if absent or over 10 minutes early, or if minute data is over 15 minutes old.",
    stored_price_usd: "Undated USD price in the token record, null if absent or a current source is used.",
    change_1h: "One-hour percentage change, null without a reliable baseline or current index.",
    change_24h: "24-hour percentage change, null without a reliable baseline or current index.",
    change_7d: "Seven-day percentage change, null before seven days or without a prior close or current index.",
    market_cap_usd: "Circulating valuation in USD, null if unknown or unverified.",
    fdv_usd: "Total supply valuation in USD, null if unknown or unverified.",
    volume_24h_usd:
      "24-hour USD volume from recorded launchpad trades only, never from a price service. Null without trade records or a current index.",
    liquidity_usd:
      "USD balance of a supported launchpad pool, null without one. Always null for PAX and SID because their prices index fixed baskets without a backing pool.",
    total_supply: "Total supply in whole coins, null if unknown.",
    circulating_supply: "Circulating whole coins, null if unknown.",
    high_24h_usd:
      "Highest USD price in the last 24 hourly buckets, including the current PAX or SID quote. Null without recent candles.",
    low_24h_usd:
      "Lowest USD price in the last 24 hourly buckets, including the current PAX or SID quote. Null without recent candles."
  }
  @common @fields
          |> Map.merge(
            Map.new(@counts, fn {key, text} -> {key, %Schema{type: :integer, nullable: true, description: text}} end)
          )
          |> Map.merge(
            Map.new(@amounts, fn {key, text} -> {key, %Schema{type: :string, nullable: true, description: text}} end)
          )
  @links Map.new(~w(website x telegram docs)a, fn kind ->
           {kind, %Schema{type: :string, nullable: true, description: "First HTTPS #{kind} link or null if absent."}}
         end)
  @overview Map.merge(@common, %{
              about: %Schema{
                type: :string,
                nullable: true,
                description: "Untrusted plain text description, null if absent. Never render as HTML."
              },
              links: %Schema{
                type: :object,
                nullable: true,
                properties: @links,
                required: Map.keys(@links),
                description: "Links by host, null if metadata is unavailable."
              }
            })
  @item Map.put(@common, :spark, %Schema{
          type: :array,
          items: %Schema{type: :string},
          maxItems: 24,
          description: "Hourly USD closes, oldest first. Gaps carry forward only after the first trade."
        })
  @busy {"Source temporarily unavailable", "application/json",
         %Schema{type: :object, properties: %{message: %Schema{type: :string}}}}

  operation(:overview,
    summary: "Get token figures",
    description:
      "Whole-coin amounts, USD values and percentages are decimal strings. Missing and expired figures are null.",
    parameters: [@address | base_params()],
    responses: [
      ok:
        {"Token overview", "application/json",
         %Schema{type: :object, properties: @overview, required: Map.keys(@overview)}},
      not_found: NotFoundResponse.response(),
      unprocessable_entity: JsonErrorResponse.response(),
      service_unavailable: @busy
    ]
  )

  def overview(conn, %{address_hash_param: address}),
    do: respond(conn, TokenFigures.read({:overview, String.downcase(address)}), 5)

  operation(:tokens,
    summary: "List PAX and ERC-20 token figures",
    description: "Up to 500 coins including those with no quote. Decimal strings use whole coins, USD and percent.",
    parameters: base_params(),
    responses: [
      ok:
        {"Market snapshot", "application/json",
         %Schema{
           type: :object,
           required: [:items, :updated_at],
           properties: %{
             updated_at: %Schema{
               type: :integer,
               nullable: true,
               description: "Latest observation time in Unix seconds, null without quotes."
             },
             items: %Schema{
               type: :array,
               maxItems: 500,
               items: %Schema{type: :object, properties: @item, required: Map.keys(@item)}
             }
           }
         }},
      unprocessable_entity: JsonErrorResponse.response(),
      service_unavailable: @busy
    ]
  )

  def tokens(conn, _), do: respond(conn, TokenFigures.read(:list), 5)

  @ohlc Map.new([o: "First trade", h: "Highest", l: "Lowest", c: "Last trade"], fn {key, label} ->
          {key, %Schema{type: :string, description: "#{label} price in USD."}}
        end)
  @candle Map.merge(@ohlc, %{
            t: %Schema{type: :integer, description: "Start of the UTC bucket in Unix seconds."},
            v: %Schema{
              type: :string,
              nullable: true,
              description: "USD buy plus sell volume. Null for Chainflow or unknown volume."
            }
          })
  @resolution %Schema{type: :string, enum: ~w(1m 5m 15m 1h 4h 1d), description: "Candle duration."}
  @time %Schema{type: :integer, minimum: 0, maximum: 253_402_214_399}
  operation(:candles,
    summary: "Get historical token candles",
    description:
      "Oldest first, newest 500 non-empty buckets of the requested range. Defaults to the last 200 steps. Bounds include their containing bucket.",
    parameters:
      base_params() ++
        [
          @address,
          %Parameter{
            name: :resolution,
            in: :query,
            required: true,
            schema: @resolution,
            description: "Bucket duration."
          },
          %Parameter{name: :from, in: :query, schema: @time, description: "First Unix second."},
          %Parameter{name: :to, in: :query, schema: @time, description: "Last Unix second, defaults to now."}
        ],
    responses: [
      ok:
        {"Token prices", "application/json",
         %Schema{
           type: :object,
           required: [:resolution, :first_t, :items],
           properties: %{
             resolution: @resolution,
             first_t: %Schema{
               type: :integer,
               nullable: true,
               description: "First price day in Unix seconds, independent of this range. Null if no price is known."
             },
             items: %Schema{
               type: :array,
               maxItems: 500,
               items: %Schema{type: :object, properties: @candle, required: Map.keys(@candle)}
             }
           }
         }},
      not_found: NotFoundResponse.response(),
      unprocessable_entity: JsonErrorResponse.response(),
      service_unavailable: @busy
    ]
  )

  def candles(conn, %{address_hash_param: address} = params) do
    case TokenFigures.Ranges.get(String.downcase(address), params) do
      :invalid ->
        conn
        |> put_status(422)
        |> json(%{
          errors: [%{title: "Invalid range", source: %{pointer: "/from"}, detail: "from must not be after to"}]
        })

      result ->
        respond(conn, result)
    end
  end

  @trade %{
    t: %Schema{type: :integer, nullable: true, description: "Trade block time in Unix seconds, null until indexed."},
    side: %Schema{type: :string, enum: ["buy", "sell"], description: "Side of the swap."},
    amount: %Schema{type: :string, nullable: true, description: "Whole tokens exchanged, null without token decimals."},
    price_usd: %Schema{
      type: :string,
      nullable: true,
      description: "Executed USD per token, null without a positive amount or USD value."
    },
    value_usd: %Schema{type: :string, nullable: true, description: "USD value exchanged, null if unavailable."},
    tx_hash: %Schema{type: :string, description: "Swap transaction hash."},
    trader: %Schema{type: :string, nullable: true, description: "Swap sender, null when unknown."}
  }

  operation(:trades,
    summary: "Get recent token trades",
    description: "Launchpad swaps in descending block and log order. Returns an empty array without a pool.",
    parameters:
      base_params() ++
        [
          @address,
          %Parameter{
            name: :limit,
            in: :query,
            description: "Maximum trades, default 50.",
            schema: %Schema{type: :integer, minimum: 1, maximum: 100}
          }
        ],
    responses: [
      ok:
        {"Trades", "application/json",
         %Schema{
           type: :object,
           required: [:items],
           properties: %{
             items: %Schema{type: :array, items: %Schema{type: :object, properties: @trade, required: Map.keys(@trade)}}
           }
         }},
      not_found: NotFoundResponse.response(),
      unprocessable_entity: JsonErrorResponse.response(),
      service_unavailable: @busy
    ]
  )

  def trades(conn, params), do: items(conn, params, :trades, 50)

  @holder %{
    address: %Schema{type: :string, description: "Account address."},
    name: %Schema{type: :string, nullable: true, description: "Public explorer name or null if absent."},
    is_contract: %Schema{type: :boolean, description: "Whether contract code is indexed."},
    amount: %Schema{type: :string, nullable: true, description: "Balance in whole coins or null without decimals."},
    share: %Schema{
      type: :string,
      nullable: true,
      description: "Percent of total supply, null without a balance or positive supply."
    }
  }

  operation(:top_holders,
    summary: "List the largest holders",
    description: "Descending indexed balances, using the accounts list for PAX.",
    parameters:
      base_params() ++
        [
          @address,
          %Parameter{
            name: :limit,
            in: :query,
            description: "Maximum holders, default 20.",
            schema: %Schema{type: :integer, minimum: 1, maximum: 50}
          }
        ],
    responses: [
      ok:
        {"Holders", "application/json",
         %Schema{
           type: :object,
           required: [:items],
           properties: %{
             items: %Schema{
               type: :array,
               items: %Schema{type: :object, properties: @holder, required: Map.keys(@holder)}
             }
           }
         }},
      not_found: NotFoundResponse.response(),
      unprocessable_entity: JsonErrorResponse.response(),
      service_unavailable: @busy
    ]
  )

  def top_holders(conn, params), do: items(conn, params, :holders, 20)

  defp items(conn, params, key, default) do
    with {:ok, rows} <- TokenFigures.read({key, String.downcase(params.address_hash_param)}) do
      respond(conn, {:ok, Jason.encode!(%{items: Enum.take(rows, params[:limit] || default)})})
    else
      error -> respond(conn, error)
    end
  end

  defp respond(conn, result, max_age \\ 15)

  defp respond(conn, {:ok, body}, max_age) do
    conn
    |> put_resp_header("cache-control", "public, max-age=#{max_age}")
    |> put_resp_content_type("application/json")
    |> send_resp(200, body)
  end

  defp respond(conn, :busy, _) do
    conn |> put_resp_header("retry-after", "60") |> put_status(503) |> json(%{message: "Service unavailable"})
  end

  defp respond(_, error, _), do: error
end
