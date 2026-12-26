defmodule Explorer.Repo.Migrations.IndexAcceptedMarketHistory do
  use Ecto.Migration

  @disable_ddl_transaction true
  @disable_migration_lock true

  def change do
    create(
      index(:paxeer_x_price_observations, [:market_id, "block_number DESC"],
        name: :paxeer_x_price_observations_market_id_block_number_accepted,
        where: "accepted = true",
        concurrently: true
      )
    )
  end
end
