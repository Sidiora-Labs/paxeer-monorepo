defmodule Explorer.Chain.Transaction.History.TransactionStatsMigrationTest do
  use ExUnit.Case, async: false

  alias Explorer.Repo
  alias Explorer.Repo.Migrations.AddPriceSubmissionsCountToTransactionStats, as: Migration

  @version 20_261_226_000_000

  test "down and up preserve the old daily totals and leave the split nullable" do
    Explorer.TestHelper.start_migration_owner!()

    Code.require_file(
      "priv/repo/migrations/20261226000000_add_price_submissions_count_to_transaction_stats.exs",
      Application.app_dir(:explorer)
    )

    date = ~D[1920-02-02]

    on_exit(fn ->
      Ecto.Migrator.up(Repo, @version, Migration, log: false)
      Repo.query!("DELETE FROM transaction_stats WHERE date = $1", [date])
    end)

    assert :ok = Ecto.Migrator.down(Repo, @version, Migration, log: false)
    assert [[nil]] = Repo.query!("SELECT to_regclass('transaction_day_snapshots')::text").rows
    refute "price_submissions_count" in Repo.query!("SELECT * FROM transaction_stats LIMIT 0").columns
    Repo.query!("INSERT INTO transaction_stats (date, number_of_transactions) VALUES ($1, 8)", [date])
    assert :ok = Ecto.Migrator.up(Repo, @version, Migration, log: false)

    assert [[8, nil]] =
             Repo.query!(
               "SELECT number_of_transactions, price_submissions_count FROM transaction_stats WHERE date = $1",
               [date]
             ).rows

    assert [] = Repo.query!("SELECT * FROM transaction_day_snapshots").rows
  end
end
