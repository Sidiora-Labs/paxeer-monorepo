SET LOCAL search_path = "api_stream", pg_catalog;

-- A wakeup is only a hint. Never expose a topic, partition or frame.
-- PostgreSQL coalesces identical notifications in a transaction and only
-- delivers them after commit.
CREATE FUNCTION api_stream.signal_stream_delivery() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  PERFORM pg_notify('api_stream_delivery', '');
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION api_stream.signal_stream_delivery() FROM PUBLIC;

CREATE TRIGGER stream_delivery_wakeup
AFTER INSERT ON api_stream.stream_delivery_outbox
FOR EACH STATEMENT EXECUTE FUNCTION api_stream.signal_stream_delivery();
