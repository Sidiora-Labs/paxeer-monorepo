defmodule Explorer.Repo.Migrations.AddPriceSubmissionsCountToTransactionStats do
  use Ecto.Migration

  def up do
    execute("SET LOCAL lock_timeout = '1s'")

    create table(:transaction_day_snapshots, primary_key: false) do
      add(:date, :date, primary_key: true)
      add(:minute, :integer, null: false)
      add(:evm_transactions, :bigint, null: false)
      add(:price_submissions, :bigint, null: false)
      add(:gas_used, :numeric, null: false)
    end

    # Take the exclusive lock last. No default, rewrite or data scan.
    alter table(:transaction_stats) do
      add(:price_submissions_count, :bigint)
    end
  end

  def down do
    execute("SET LOCAL lock_timeout = '1s'")
    drop_if_exists(table(:transaction_day_snapshots))

    alter table(:transaction_stats) do
      remove(:price_submissions_count)
    end
  end
end
