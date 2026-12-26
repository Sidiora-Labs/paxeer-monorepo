defmodule BlockScoutWeb.Schemas.API.V2.SmartContract.Counters do
  @moduledoc false
  require OpenApiSpex
  alias BlockScoutWeb.Schemas.API.V2.General

  OpenApiSpex.schema(%{
    description: "Smart contracts counters",
    type: :object,
    properties: %{
      smart_contracts: %OpenApiSpex.Schema{
        allOf: [General.IntegerString],
        description: "Total number of contracts with code longer than one byte."
      },
      new_smart_contracts_24h: %OpenApiSpex.Schema{
        allOf: [General.IntegerString],
        description: "Number of contracts with code longer than one byte created in the last 24 hours."
      },
      verified_smart_contracts: General.IntegerString,
      new_verified_smart_contracts_24h: General.IntegerString
    }
  })
end
