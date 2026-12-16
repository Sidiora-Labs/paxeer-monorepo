defmodule BlockScoutWeb.Schemas.API.V2.PaxeerX.Pool do
  require OpenApiSpex
  alias OpenApiSpex.Schema
  alias BlockScoutWeb.Schemas.API.V2.General

  OpenApiSpex.schema(%{
    title: "PaxeerXEvoSwapPool",
    type: :object,
    properties: %{
      id: General.FullHash,
      class: %Schema{type: :string, enum: ["cl", "oracle"]},
      manager: General.AddressHash,
      block_number: %Schema{type: :integer},
      parameters: %Schema{
        type: :object,
        additionalProperties: true,
        description: "Latest indexed ABI fields; integer values are decimal strings"
      }
    },
    required: [:id, :class, :manager, :block_number, :parameters],
    additionalProperties: false
  })
end

defmodule BlockScoutWeb.Schemas.API.V2.PaxeerX.Pool.Event do
  require OpenApiSpex
  alias OpenApiSpex.Schema
  alias BlockScoutWeb.Schemas.API.V2.General

  OpenApiSpex.schema(%{
    title: "PaxeerXEvoSwapPoolEvent",
    type: :object,
    properties: %{
      pool_id: General.FullHash,
      event_name: %Schema{type: :string},
      block_number: %Schema{type: :integer},
      block_hash: General.FullHash,
      transaction_hash: General.FullHash,
      log_index: %Schema{type: :integer},
      parameters: %Schema{type: :object, additionalProperties: true}
    },
    required: [:pool_id, :event_name, :block_number, :block_hash, :transaction_hash, :log_index, :parameters],
    additionalProperties: false
  })
end
