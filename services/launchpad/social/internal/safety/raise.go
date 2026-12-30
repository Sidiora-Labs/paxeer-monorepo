package safety

import (
	"context"

	"github.com/jackc/pgx/v5"
)

// RaiseReport runs after the case upsert has locked the reporter/target row.
// The next statement sees the preceding writer's committed action. The initial
// category stays immutable. Only a strictly higher reason reopens the case.
func RaiseReport(ctx context.Context, tx pgx.Tx, c *Case, reason string) (bool, error) {
	var raised bool
	err := tx.QueryRow(ctx, `WITH prior AS (
 SELECT c.id,c.state,c.revision,COALESCE((
  SELECT a.reason FROM safety_actions a WHERE a.case_id=c.id AND a.kind='report_raised'
  ORDER BY a.revision DESC LIMIT 1),c.category) AS reason
 FROM safety_cases c WHERE c.id=$1
), changed AS (
 UPDATE safety_cases c SET state='open',revision=c.revision+1
 FROM prior p WHERE c.id=p.id AND (
  ($2::text='sexual_or_child_danger' AND p.reason<>'sexual_or_child_danger') OR
  ($2::text='abuse_or_threats' AND p.reason NOT IN ('sexual_or_child_danger','abuse_or_threats')))
 RETURNING c.id,c.state,c.revision
)
SELECT COALESCE(u.state,p.state),COALESCE(u.revision,p.revision),
 CASE WHEN u.id IS NULL THEN p.reason ELSE $2::text END,u.id IS NOT NULL
FROM prior p LEFT JOIN changed u ON u.id=p.id`, c.ID, reason).Scan(&c.State, &c.Revision, &c.EffectiveCategory, &raised)
	if err != nil || !raised {
		return false, err
	}
	const actor = "system:report-raise"
	system := Principal{Wallet: actor, SessionID: actor, Role: "system", Pools: []string{c.PoolID}}
	if _, err = audit(ctx, tx, system, &c.ID, "report_raised", c.EffectiveCategory, "report-raise-v1", c.Revision); err != nil {
		return false, err
	}
	return true, nil
}
