SET LOCAL search_path = "api_stream", pg_catalog;

-- Writers now wake the relay after commit. Readers also poll the outbox.
DROP TRIGGER stream_delivery_wakeup ON api_stream.stream_delivery_outbox;
DROP FUNCTION api_stream.signal_stream_delivery();
