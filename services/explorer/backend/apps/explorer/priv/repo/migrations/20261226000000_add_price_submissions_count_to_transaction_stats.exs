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
    execute("""
    DO $$
    BEGIN
      FOR attempt IN 1..5 LOOP
        BEGIN
          ALTER TABLE transaction_stats ADD COLUMN price_submissions_count bigint;
          RETURN;
        EXCEPTION WHEN lock_not_available THEN
          IF attempt = 5 THEN RAISE; END IF;
          PERFORM pg_sleep(0.25);
        END;
      END LOOP;
    END $$;
    """)
  end

  def down do
    execute("SET LOCAL lock_timeout = '1s'")
    drop_if_exists(table(:transaction_day_snapshots))

    alter table(:transaction_stats) do
      remove(:price_submissions_count)
    end
  end
end
