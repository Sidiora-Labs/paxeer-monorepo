defmodule Explorer.Repo.Migrations.SerializePaxeerXPriceWriters do
  use Ecto.Migration

  @lock_timeout "5s"

  def up do
    execute("SET LOCAL lock_timeout = '#{@lock_timeout}'")
    execute("LOCK TABLE paxeer_x_price_updates IN SHARE ROW EXCLUSIVE MODE")

    execute("""
    CREATE OR REPLACE FUNCTION paxeer_x_one_price_writer() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      PERFORM pg_advisory_xact_lock(hashtextextended('paxeer_x_price_updates', 0));
      RETURN NULL;
    END
    $$
    """)

    execute("DROP TRIGGER IF EXISTS price_one_writer ON paxeer_x_price_updates")

    execute("""
    CREATE TRIGGER price_one_writer
    BEFORE INSERT OR DELETE ON paxeer_x_price_updates
    FOR EACH STATEMENT EXECUTE FUNCTION paxeer_x_one_price_writer()
    """)
  end

  def down do
    execute("DROP TRIGGER IF EXISTS price_one_writer ON paxeer_x_price_updates")
    execute("DROP FUNCTION IF EXISTS paxeer_x_one_price_writer()")
  end
end
