defmodule Explorer.Chain.PaxeerX.PoolEvent do
  use Explorer.Schema
  alias Explorer.Chain.Hash
  @primary_key false
  typed_schema "paxeer_x_pool_events" do
    field(:block_hash, Hash.Full, primary_key: true)
    field(:log_index, :integer, primary_key: true)
    field(:transaction_hash, Hash.Full, primary_key: true)
    field(:block_number, :integer)
    field(:pool_id, Hash.Full)
    field(:manager, Hash.Address)
    field(:event_name, :string)
    field(:parameters, :map)
  end
end
