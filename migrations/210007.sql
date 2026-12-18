CREATE INDEX discovery_enabled_rules ON narrative_discovery.rules (id)
    WHERE document->>'Disabled' = 'false';
CREATE INDEX discovery_unpublished ON narrative_discovery.outbox (id) WHERE NOT published;
