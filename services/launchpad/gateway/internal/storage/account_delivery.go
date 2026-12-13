package storage

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

func (a *Authority) accountDelivery() string {
	return pgx.Identifier{a.MetadataSchema, "account_delivery_v2"}.Sanitize()
}

// Account assets have no token pool. Bind the complete variant to its scanned
// original, and consult live moderation and deletion state even on cache hits.
func (a *Authority) allowAccount(ctx context.Context, key, owner, id, size string) error {
	query := `SELECT a.hash,a.created_at,a.investigation_hold,l.object_key IS NOT NULL
 FROM ` + a.accountDelivery() + ` a
 LEFT JOIN ` + a.table("restrictions") + ` r ON r.hash=a.hash
 LEFT JOIN ` + a.table("lineage") + ` l ON l.hash=a.hash AND l.object_key=$4
 WHERE a.owner_wallet=$1 AND a.id=$2 AND a.variants->>($3::text)=$4
 AND COALESCE(r.state,'approved')='approved'
 AND l.removed_at IS NULL AND (l.kind IS NULL OR l.kind='variant')
 AND NOT EXISTS (SELECT 1 FROM ` + a.table("tombstones") + ` t WHERE t.hash=a.hash)
 AND NOT EXISTS (SELECT 1 FROM ` + a.safety("safety_visibility") + ` v
 WHERE v.target_type='asset' AND v.target_id=a.id::text AND (v.status<>'restored' OR v.revision<1))`
	var hash string
	var created time.Time
	var hold, registered bool
	err := a.Pool.QueryRow(ctx, query, owner, id, size, key).Scan(&hash, &created, &hold, &registered)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrRestricted
	}
	if err != nil {
		return ErrUnavailable
	}
	if registered {
		return nil
	}
	// Register before the first cache fill so hash purges include this variant.
	return a.RegisterLineage(ctx, LineageObject{Hash: hash, Key: key, Kind: variantKind, LegalHold: hold, RetainUntil: created.Add(365 * 24 * time.Hour)})
}

func (a *Authority) approvedSource(ctx context.Context, object LineageObject) (bool, error) {
	var allowed bool
	if object.Kind == variantKind && strings.HasPrefix(object.Key, "approved/account/") {
		parts := strings.Split(object.Key, "/")
		err := a.Pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM `+a.accountDelivery()+` WHERE hash=$1 AND owner_wallet=$2 AND id=$3 AND variants->>($4::text)=$5)`, object.Hash, parts[2], parts[3], parts[4], object.Key).Scan(&allowed)
		return allowed, err
	}
	err := a.Pool.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM "+a.metadata("assets")+" WHERE hash=$1 AND state='APPROVED' AND scanner_engine<>'' AND scanner_revision<>'')", object.Hash).Scan(&allowed)
	return allowed, err
}
