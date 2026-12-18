defmodule Explorer.Repo.Migrations.IndexPriceFeedWorkQueues do
  use Ecto.Migration

  @disable_ddl_transaction true
  @disable_migration_lock true

  def change do
    create_if_not_exists(
      index(:paxeer_x_price_acceptance_backfill, [:block_number, :block_hash],
        name: :price_replay_held,
        where: "completed = false AND error IS NOT NULL",
        concurrently: true
      )
    )

    create_if_not_exists(
      index(:paxeer_x_price_feed_scanned_blocks, [:block_number],
        name: :price_scan_failed,
        where: "status = 'failed'",
        concurrently: true
      )
    )
  end
end
