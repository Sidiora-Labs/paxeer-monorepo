CREATE INDEX indexer_outbox_multihop ON indexer.indexer_ingest_outbox
 (chain_id,transaction_hash,log_index) WHERE event_kind='MultihopSwap';
