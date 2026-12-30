package safety

import (
	"context"
	"encoding/json"
	"log/slog"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const (
	// ReportThreshold is how many different people must report a coin chat
	// message before it is hidden for everybody until a moderator decides.
	ReportThreshold = 3
	// ReportsPerHour bounds the new reports of one person.
	ReportsPerHour = 20

	messageTarget         = "message"
	thresholdActor        = "system:report-threshold"
	thresholdPolicy       = "report-threshold-v1"
	visibilityRemovedKind = "visibility_removed"
)

// limitReports serializes the reports of one person and refuses new ones above
// ReportsPerHour. Repeating an earlier report adds nothing and is not refused.
func limitReports(ctx context.Context, tx pgx.Tx, reporter, targetType, targetID string) error {
	if _, e := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, "reporter:"+reporter); e != nil {
		return e
	}
	var recent int
	var repeated bool
	if e := tx.QueryRow(ctx, `SELECT count(*) FILTER (WHERE created_at>now()-interval '1 hour'),COALESCE(bool_or(target_type=$2 AND target_id=$3),false) FROM safety_cases WHERE reporter=$1`, reporter, targetType, targetID).Scan(&recent, &repeated); e != nil {
		return e
	}
	if recent >= ReportsPerHour && !repeated {
		return RateLimited{RetryAfterSeconds: 3600}
	}
	return nil
}

// hideReported removes a coin chat message once ReportThreshold different people
// other than its sender have reported it. It runs after the insert of c: the
// lock makes the last of several simultaneous reports see all the others. A
// message that already has a visibility row was decided and is left alone.
func hideReported(ctx context.Context, tx pgx.Tx, c Case) error {
	if e := lockTarget(ctx, tx, c.TargetType, c.TargetID); e != nil {
		return e
	}
	var reporters int
	var decided bool
	if e := tx.QueryRow(ctx, `SELECT count(DISTINCT lower(reporter)),EXISTS(SELECT 1 FROM safety_visibility WHERE target_type=$1 AND target_id=$2) FROM safety_cases WHERE target_type=$1 AND target_id=$2 AND state IN ('open','triaged') AND lower(reporter)<>lower(affected_wallet)`, c.TargetType, c.TargetID).Scan(&reporters, &decided); e != nil {
		return e
	}
	if decided || reporters < ReportThreshold {
		return nil
	}
	v := Visibility{TargetType: c.TargetType, TargetID: c.TargetID, Status: removedState, CaseID: c.ID, Revision: 1}
	system := Principal{Wallet: thresholdActor, SessionID: thresholdActor, Role: "system", Pools: []string{c.PoolID}}
	if e := recordVisibility(ctx, tx, system, v, "reported by different people", thresholdPolicy); e != nil {
		return e
	}
	slog.InfoContext(ctx, "chat message hidden by reports", "message", c.TargetID, "pool", c.PoolID)
	return nil
}

// removeActioned hides a coin chat message for everybody when a moderator acts on
// a report about it, whatever the number of reports.
func removeActioned(ctx context.Context, tx pgx.Tx, p Principal, caseID, reason, policy string) error {
	v := Visibility{CaseID: caseID, Status: removedState}
	var pool string
	if e := tx.QueryRow(ctx, `SELECT target_type,target_id,pool_id FROM safety_cases WHERE id=$1`, caseID).Scan(&v.TargetType, &v.TargetID, &pool); e != nil {
		return e
	}
	if v.TargetType != messageTarget || pool == "" {
		return nil
	}
	if e := lockTarget(ctx, tx, v.TargetType, v.TargetID); e != nil {
		return e
	}
	var revision int64
	var status string
	e := tx.QueryRow(ctx, `SELECT revision,status FROM safety_visibility WHERE target_type=$1 AND target_id=$2`, v.TargetType, v.TargetID).Scan(&revision, &status)
	if e != nil && e != pgx.ErrNoRows {
		return e
	}
	if status == removedState {
		return nil
	}
	v.Revision = revision + 1
	return recordVisibility(ctx, tx, p, v, reason, policy)
}

// restoreDismissed shows a message again when a report on it is dismissed and
// only the report threshold hid it. It stays hidden while another report on it
// is actioned or its sender is banned.
func (s *Store) restoreDismissed(ctx context.Context, tx pgx.Tx, p Principal, caseID, reason, policy string) error {
	v := Visibility{CaseID: caseID, Status: restoredState}
	var pool, affected string
	if e := tx.QueryRow(ctx, `SELECT target_type,target_id,pool_id,affected_wallet FROM safety_cases WHERE id=$1`, caseID).Scan(&v.TargetType, &v.TargetID, &pool, &affected); e != nil {
		return e
	}
	if v.TargetType != messageTarget || pool == "" {
		return nil
	}
	if e := lockTarget(ctx, tx, v.TargetType, v.TargetID); e != nil {
		return e
	}
	var revision int64
	e := tx.QueryRow(ctx, `SELECT v.revision FROM safety_visibility v WHERE v.target_type=$1 AND v.target_id=$2 AND v.status='removed' AND EXISTS(SELECT 1 FROM safety_actions a WHERE a.case_id=v.case_id AND a.actor=$3 AND a.kind=$4 AND a.revision=v.revision) AND NOT EXISTS(SELECT 1 FROM safety_cases c WHERE c.target_type=v.target_type AND c.target_id=v.target_id AND c.state='actioned')`, v.TargetType, v.TargetID, thresholdActor, visibilityRemovedKind).Scan(&revision)
	if e == pgx.ErrNoRows {
		return nil
	}
	if e != nil {
		return e
	}
	if affected != "" {
		for _, scope := range [][2]string{{"global", ""}, {poolResource, pool}} {
			switch s.CheckTx(ctx, tx, affected, scope[0], scope[1]) {
			case Allow:
			case Deny:
				return nil
			default:
				return ErrUnavailable
			}
		}
	}
	v.Revision = revision + 1
	return recordVisibility(ctx, tx, p, v, reason, policy)
}

func lockTarget(ctx context.Context, tx pgx.Tx, targetType, targetID string) error {
	_, e := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, targetType+":"+targetID)
	return e
}

// recordVisibility writes the overlay, its audit row and its outbox event. The
// caller holds the target lock and has checked the revision.
func recordVisibility(ctx context.Context, tx pgx.Tx, p Principal, v Visibility, reason, policy string) error {
	if _, e := tx.Exec(ctx, `INSERT INTO safety_visibility(target_type,target_id,revision,status,case_id)VALUES($1,$2,$3,$4,$5) ON CONFLICT(target_type,target_id) DO UPDATE SET revision=EXCLUDED.revision,status=EXCLUDED.status,case_id=EXCLUDED.case_id`, v.TargetType, v.TargetID, v.Revision, v.Status, v.CaseID); e != nil {
		return e
	}
	if _, e := audit(ctx, tx, p, &v.CaseID, "visibility_"+v.Status, reason, policy, v.Revision); e != nil {
		return e
	}
	payload, e := json.Marshal(v)
	if e != nil {
		return e
	}
	_, e = tx.Exec(ctx, `INSERT INTO safety_outbox(id,kind,entity_id,revision,payload)VALUES($1,'visibility_changed',$2,$3,$4)`, uuid.NewString(), v.TargetType+":"+v.TargetID, v.Revision, payload)
	return e
}

// ReportedMessages returns which of the messages the viewer has reported. Only
// the viewer's own history may carry the answer.
func ReportedMessages(ctx context.Context, tx pgx.Tx, viewer string, messages []string) (map[string]bool, error) {
	rows, e := tx.Query(ctx, `SELECT target_id FROM safety_cases WHERE reporter=$1 AND target_type='message' AND target_id=ANY($2::text[])`, viewer, messages)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	reported := map[string]bool{}
	for rows.Next() {
		var id string
		if e = rows.Scan(&id); e != nil {
			return nil, e
		}
		reported[id] = true
	}
	return reported, rows.Err()
}
