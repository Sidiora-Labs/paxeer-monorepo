CREATE INDEX indexer_outbox_publication ON indexer.indexer_ingest_outbox
 ((payload->>'publicationId')) WHERE event_kind IN ('accounting.market.v1','accounting.inventory.v1');
