defmodule Explorer.Chain.PaxeerX.Pool do
  use Explorer.Schema
  alias Explorer.Chain.Hash
  @primary_key false
  typed_schema "paxeer_x_pools" do
    field(:id, Hash.Full, primary_key: true)
    field(:block_hash, Hash.Full, primary_key: true)
    field(:block_number, :integer)
    field(:log_index, :integer)
    field(:manager, Hash.Address)
    field(:class, :string)
    field(:parameters, :map)
  end
end
