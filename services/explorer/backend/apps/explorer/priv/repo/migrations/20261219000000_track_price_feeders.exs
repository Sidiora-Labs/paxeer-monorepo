defmodule Explorer.Repo.Migrations.TrackPriceFeeders do
  use Ecto.Migration

  def up do
    execute("SET LOCAL lock_timeout = '500ms'")

    execute("""
    CREATE TABLE paxeer_x_feeder_counts (
      feeder_hash bytea PRIMARY KEY,
      submissions bigint NOT NULL CHECK (submissions >= 0)
    )
    """)

    execute("""
    CREATE TABLE paxeer_x_feeder_progress (
      singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
      height bigint NOT NULL DEFAULT -1,
      position integer NOT NULL DEFAULT -1,
      submission bytea NOT NULL DEFAULT '',
      complete boolean NOT NULL DEFAULT false
    )
    """)

    execute("INSERT INTO paxeer_x_feeder_progress DEFAULT VALUES")

    # The importer replaces a height by deleting and inserting its submissions.
    # Lock the block against consensus changes, then share the cursor with other
    # writers. The backfill takes the exclusive cursor lock before its snapshot.
    execute("""
    CREATE FUNCTION paxeer_x_count_submission() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      item paxeer_x_price_updates;
      canonical boolean;
    BEGIN
      item := CASE WHEN TG_OP = 'INSERT' THEN NEW ELSE OLD END;
      SELECT consensus INTO canonical FROM blocks WHERE hash = item.block_hash FOR SHARE;
      IF canonical AND (SELECT complete OR
          (item.block_number, item.index, item.hash) <= (height, position, submission)
          FROM paxeer_x_feeder_progress FOR SHARE) THEN
        IF TG_OP = 'INSERT' THEN
          INSERT INTO paxeer_x_feeder_counts VALUES (item.feeder_hash, 1)
          ON CONFLICT (feeder_hash) DO UPDATE
            SET submissions = paxeer_x_feeder_counts.submissions + 1;
        ELSE
          UPDATE paxeer_x_feeder_counts SET submissions = submissions - 1
          WHERE feeder_hash = item.feeder_hash;
        END IF;
      END IF;
      RETURN NULL;
    END
    $$
    """)

    # On block deletion the cascading submission deletes can no longer see
    # their parent. Account for them here, just like loss of consensus.
    execute("""
    CREATE FUNCTION paxeer_x_count_consensus_change() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      cursor_row paxeer_x_feeder_progress;
      feeder record;
    BEGIN
      SELECT * INTO cursor_row FROM paxeer_x_feeder_progress FOR SHARE;
      FOR feeder IN
        SELECT feeder_hash, count(*) AS quantity FROM paxeer_x_price_updates
        WHERE block_hash = OLD.hash AND (cursor_row.complete OR
          (block_number, index, hash) <= (cursor_row.height, cursor_row.position, cursor_row.submission))
        GROUP BY feeder_hash ORDER BY feeder_hash
      LOOP
        IF OLD.consensus THEN
          UPDATE paxeer_x_feeder_counts SET submissions = submissions - feeder.quantity
          WHERE feeder_hash = feeder.feeder_hash;
        ELSE
          INSERT INTO paxeer_x_feeder_counts VALUES (feeder.feeder_hash, feeder.quantity)
          ON CONFLICT (feeder_hash) DO UPDATE
            SET submissions = paxeer_x_feeder_counts.submissions + EXCLUDED.submissions;
        END IF;
      END LOOP;
      RETURN OLD;
    END
    $$
    """)

    execute("""
    CREATE TRIGGER price_consensus_changed AFTER UPDATE OF consensus ON blocks
    FOR EACH ROW WHEN (OLD.consensus IS DISTINCT FROM NEW.consensus)
    EXECUTE FUNCTION paxeer_x_count_consensus_change()
    """)

    execute("""
    CREATE TRIGGER price_block_removed BEFORE DELETE ON blocks
    FOR EACH ROW WHEN (OLD.consensus)
    EXECUTE FUNCTION paxeer_x_count_consensus_change()
    """)

    execute("""
    CREATE TRIGGER price_submission_changed AFTER INSERT OR DELETE ON paxeer_x_price_updates
    FOR EACH ROW EXECUTE FUNCTION paxeer_x_count_submission()
    """)
  end

  def down do
    execute("DROP TRIGGER price_submission_changed ON paxeer_x_price_updates")
    execute("DROP TRIGGER price_block_removed ON blocks")
    execute("DROP TRIGGER price_consensus_changed ON blocks")
    execute("DROP FUNCTION paxeer_x_count_consensus_change()")
    execute("DROP FUNCTION paxeer_x_count_submission()")
    drop(table(:paxeer_x_feeder_progress))
    drop(table(:paxeer_x_feeder_counts))
  end
end
