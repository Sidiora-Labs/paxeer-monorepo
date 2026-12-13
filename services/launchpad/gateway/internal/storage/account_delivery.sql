-- Install before the gateway rollout. Only expose scanner-approved variants.
-- A new upload can be previewed before the next profile save. After that save
-- only the selected IDs remain public, even if the objects still exist.
CREATE OR REPLACE VIEW metadata.account_delivery_v2 AS
SELECT a.id, a.owner_wallet, a.hash, a.variants, a.investigation_hold, a.created_at
FROM metadata.account_assets_v2 a
LEFT JOIN users.account_profiles_v1 p ON p.wallet = a.owner_wallet
WHERE a.state = 'APPROVED' AND NOT a.blocked
  AND a.scanner_engine <> '' AND a.scanner_revision <> ''
  AND (p.wallet IS NULL OR (NOT p.deleted AND (
    a.id::text IN (p.profile->>'avatarAssetId', p.profile->>'bannerAssetId')
    OR a.created_at > (p.profile->>'updatedAt')::timestamptz
  )));
REVOKE ALL ON metadata.account_delivery_v2 FROM PUBLIC;
GRANT SELECT ON metadata.account_delivery_v2 TO identity_runtime;
