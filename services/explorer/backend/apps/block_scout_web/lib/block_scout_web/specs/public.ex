defmodule BlockScoutWeb.Specs.Public do
  @moduledoc """
  This module defines the public API specification for the BlockScoutWeb application.
  """

  alias BlockScoutWeb.Routers.{ApiRouter, SmartContractsApiV2Router, TokensApiV2Router, UtilsApiV2Router}
  alias BlockScoutWeb.Specs
  alias BlockScoutWeb.Specs.Private
  alias OpenApiSpex.{Contact, Info, OpenApi, Paths, Server}
  alias Utils.Helper

  @behaviour OpenApi

  @doc false
  def route_groups do
    [
      ApiRouter.__routes__(),
      Specs.routes_with_prefix(TokensApiV2Router, "/v2/tokens"),
      Specs.routes_with_prefix(SmartContractsApiV2Router, "/v2/smart-contracts"),
      Specs.routes_with_prefix(UtilsApiV2Router, "/v2/utils")
    ]
  end

  @impl OpenApi
  def spec, do: spec(route_groups())

  @doc false
  def spec([api | forwarded]) do
    paths = Map.merge(Paths.from_routes(api), Private.account_paths(:public))

    %OpenApi{
      servers: [
        %Server{url: to_string(Helper.instance_url() |> URI.append_path("/api"))}
      ],
      info: %Info{
        title: "Blockscout",
        description:
          "Explorer API, including /account/v2/tags address and transaction lookups. " <>
            "Account session cookies add the signed-in user's private labels and watchlist names to these lookups.",
        version: to_string(Application.spec(:block_scout_web, :vsn)),
        contact: %Contact{
          email: "info@blockscout.com"
        }
      },
      paths: Enum.reduce(forwarded, paths, &Map.merge(&2, Paths.from_routes(&1)))
    }
    |> OpenApiSpex.resolve_schema_modules()
  end
end
