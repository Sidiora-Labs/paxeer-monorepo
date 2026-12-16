defmodule BlockScoutWeb.Schemas.API.V2.PaxeerX.PriceRound do
  require OpenApiSpex
  alias OpenApiSpex.Schema
  alias BlockScoutWeb.Schemas.API.V2.General

  OpenApiSpex.schema(%{
    title: "PaxeerXPriceRound",
    type: :object,
    properties: %{
      market_id: General.IntegerString,
      block_number: %Schema{type: :integer},
      block_hash: General.FullHash,
      transaction_hash: General.FullHash,
      log_index: %Schema{type: :integer},
      parameters: %Schema{
        type: :object,
        additionalProperties: true,
        description: "PriceAggregated ABI fields, integers as decimal strings"
      }
    },
    required: [:market_id, :block_number, :block_hash, :transaction_hash, :log_index, :parameters],
    additionalProperties: false
  })
end
