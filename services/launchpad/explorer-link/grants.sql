GRANT SELECT (contract_address_hash, fiat_value, circulating_market_cap, volume_24h, icon_url, name, symbol),
      UPDATE (fiat_value, circulating_market_cap, volume_24h, icon_url, name, symbol)
ON public.tokens TO :"role";

-- Only the owner can define labels. The writer can attach just these two,
-- and only for pairs whose token already exists in the explorer.
BEGIN;
INSERT INTO public.address_tags (label, display_name, inserted_at, updated_at)
VALUES ('incipio', 'Launched on incipio', now(), now()),
       ('incipio-pool', 'incipio bonding curve', now(), now())
ON CONFLICT (label) DO NOTHING;

CREATE OR REPLACE FUNCTION public.tag_incipio_pairs(tokens bytea[], pools bytea[])
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO public.address_to_tags (address_hash, tag_id, inserted_at, updated_at)
  SELECT pair.hash, tag.id, now(), now()
  FROM unnest(tokens, pools) AS p(token, pool)
  JOIN public.tokens t ON t.contract_address_hash = p.token
  CROSS JOIN LATERAL (VALUES (p.token, 'incipio'), (p.pool, 'incipio-pool')) AS pair(hash, label)
  JOIN public.address_tags tag ON tag.label = pair.label
  WHERE octet_length(p.pool) = 20 AND p.token <> p.pool
    AND NOT EXISTS (SELECT FROM public.address_to_tags a WHERE a.address_hash = pair.hash AND a.tag_id = tag.id)
  ON CONFLICT (address_hash, tag_id) DO NOTHING;
$$;
REVOKE ALL ON FUNCTION public.tag_incipio_pairs(bytea[], bytea[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.tag_incipio_pairs(bytea[], bytea[]) TO :"role";
COMMIT;
