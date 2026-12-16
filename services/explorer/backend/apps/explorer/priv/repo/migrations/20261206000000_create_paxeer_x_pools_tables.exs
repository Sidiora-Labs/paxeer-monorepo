defmodule Explorer.Repo.Migrations.CreatePaxeerXPoolsTables do
  use Ecto.Migration

  def change do
    create table(:paxeer_x_pools, primary_key: false) do
      add(:id, :bytea, primary_key: true)
      add(:block_hash, references(:blocks, column: :hash, type: :bytea, on_delete: :delete_all), primary_key: true)
      add(:block_number, :bigint, null: false)
      add(:log_index, :integer, null: false)
      add(:manager, :bytea, null: false)
      add(:class, :text, null: false)
      add(:parameters, :map, null: false)
    end

    create(index(:paxeer_x_pools, [:manager, :id]))

    for table <- [:paxeer_x_pool_events, :paxeer_x_price_rounds] do
      create table(table, primary_key: false) do
        add(:block_hash, references(:blocks, column: :hash, type: :bytea, on_delete: :delete_all), primary_key: true)
        add(:log_index, :integer, primary_key: true)
        add(:transaction_hash, :bytea, primary_key: true)
        add(:block_number, :bigint, null: false)
        add(:parameters, :map, null: false)

        if table == :paxeer_x_pool_events do
          add(:pool_id, :bytea, null: false)
          add(:manager, :bytea, null: false)
          add(:event_name, :text, null: false)
        else
          add(:market_id, :numeric, precision: 78, scale: 0, null: false)
        end
      end
    end

    create(index(:paxeer_x_pool_events, [:manager, :pool_id, "block_number DESC", "log_index DESC", :transaction_hash]))
    create(index(:paxeer_x_price_rounds, [:market_id, "block_number DESC", "log_index DESC", :transaction_hash]))

    create table(:paxeer_x_pool_scanned_blocks, primary_key: false) do
      add(:block_hash, references(:blocks, column: :hash, type: :bytea, on_delete: :delete_all), primary_key: true)
      add(:manager, :bytea, primary_key: true)
    end
  end
end
