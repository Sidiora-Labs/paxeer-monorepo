defmodule Explorer.Chain.PaxeerX.PriceRound do
  use Explorer.Schema
  alias Explorer.Chain.Hash
  @primary_key false
  typed_schema "paxeer_x_price_rounds" do
    field(:block_hash, Hash.Full, primary_key: true)
    field(:log_index, :integer, primary_key: true)
    field(:transaction_hash, Hash.Full, primary_key: true)
    field(:block_number, :integer)
    field(:market_id, :decimal)
    field(:parameters, :map)
  end
end
