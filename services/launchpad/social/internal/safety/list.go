package safety

import (
	"context"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
)

// ListCases returns the cases in the moderator's scope. Reporter and evidence are
// deliberately omitted; evidence is separately capability checked and audited.
// A coin chat message comes with its sender and text, so that a hidden one can
// be judged; that read is audited. A private message never comes with its text.
func (s *Store) ListCases(ctx context.Context, state, after string, limit int) ([]Case, error) {
	if !s.available() {
		return nil, ErrUnavailable
	}
	p, e := Actor(ctx, s.now())
	if e != nil {
		return nil, e
	}
	if !Authorized(p, "", false, s.now()) && p.Role != roomModeratorRole {
		return nil, s.denial(ctx, p, "case_list")
	}
	if limit <= 0 {
		limit = 50
	}
	if limit > 100 {
		limit = 100
	}
	if len(after) > 36 || len(state) > 16 {
		return nil, ErrInvalid
	}
	tx, e := s.DB.Begin(ctx)
	if e != nil {
		return nil, e
	}
	defer rollbackTx(ctx, tx)
	rows, e := tx.Query(ctx, `SELECT c.id,c.target_type,c.target_id,c.pool_id,c.state,c.revision,COALESCE((SELECT a.reason FROM safety_actions a WHERE a.case_id=c.id AND a.kind='report_raised' ORDER BY a.revision DESC LIMIT 1),c.category),c.created_at,(SELECT count(DISTINCT lower(r.reporter)) FROM safety_cases r WHERE r.target_type=c.target_type AND r.target_id=c.target_id AND r.state IN ('open','triaged') AND lower(r.reporter)<>lower(r.affected_wallet)),COALESCE(m.sender,''),CASE WHEN m.deleted_at IS NULL AND NOT EXISTS(SELECT 1 FROM safety_cases x WHERE x.target_type=c.target_type AND x.target_id=c.target_id AND (x.category='sexual_or_child_danger' OR EXISTS(SELECT 1 FROM safety_actions y WHERE y.case_id=x.id AND y.kind='report_raised' AND y.reason='sexual_or_child_danger'))) THEN COALESCE(m.content,'') ELSE '' END FROM safety_cases c LEFT JOIN chat_messages m ON c.target_type='message' AND c.pool_id<>'' AND m.id=c.target_id AND m.conversation_id='pool:'||c.pool_id WHERE ($1='' OR c.state=$1) AND c.id::text>$2 AND ($3 OR c.pool_id=ANY($4::text[])) ORDER BY c.id::text LIMIT $5`, state, after, p.Role == globalAdministratorRole, p.Pools, limit)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	out := make([]Case, 0)
	texts := false
	for rows.Next() {
		var c Case
		if e = rows.Scan(&c.ID, &c.TargetType, &c.TargetID, &c.PoolID, &c.State, &c.Revision, &c.Category, &c.CreatedAt, &c.ReportCount, &c.Sender, &c.Text); e != nil {
			return nil, e
		}
		texts = texts || c.Text != ""
		out = append(out, c)
	}
	if e = rows.Err(); e != nil {
		return nil, e
	}
	rows.Close()
	if texts {
		if _, e = audit(ctx, tx, p, nil, "case_text_read", "reported coin chat messages", "authority-v1", 0); e != nil {
			return nil, e
		}
	}
	return out, tx.Commit(ctx)
}

type Ban struct {
	ID, Wallet, Scope, Resource, Actor string
	Revision                           int64
}

func (s *Store) ListBans(ctx context.Context, after string, limit int) ([]Ban, error) {
	if !s.available() {
		return nil, ErrUnavailable
	}
	p, e := Actor(ctx, s.now())
	if e != nil {
		return nil, e
	}
	if !Authorized(p, "", false, s.now()) && p.Role != roomModeratorRole {
		return nil, s.denial(ctx, p, "ban_list")
	}
	if limit <= 0 {
		limit = 50
	}
	if limit > 100 {
		limit = 100
	}
	if len(after) > 36 {
		return nil, ErrInvalid
	}
	rows, e := s.DB.Query(ctx, `SELECT id,wallet,scope,resource,actor,revision FROM safety_bans WHERE id::text>$1 AND ($2 OR (scope='pool' AND resource=ANY($3::text[]))) ORDER BY id::text LIMIT $4`, after, p.Role == globalAdministratorRole, p.Pools, limit)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	out := make([]Ban, 0)
	for rows.Next() {
		var b Ban
		if e = rows.Scan(&b.ID, &b.Wallet, &b.Scope, &b.Resource, &b.Actor, &b.Revision); e != nil {
			return nil, e
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

type VoiceTargets struct {
	DB   *pgxpool.Pool
	Next TargetResolver
}

func (v VoiceTargets) Resolve(ctx context.Context, kind, id string) (string, string, error) {
	if kind != "voice_participant" {
		if v.Next == nil {
			return "", "", ErrUnavailable
		}
		return v.Next.Resolve(ctx, kind, id)
	}
	parts := strings.Split(id, ":")
	if len(parts) != 2 || !walletRE.MatchString(parts[1]) || v.DB == nil {
		return "", "", ErrInvalid
	}
	var pool, wallet, host string
	if e := v.DB.QueryRow(ctx, `SELECT r.pool_id,p.wallet,r.host_wallet FROM voice_rooms r JOIN voice_participants p ON p.room_id=r.id WHERE r.id=$1 AND p.wallet=$2`, parts[0], parts[1]).Scan(&pool, &wallet, &host); e != nil {
		return "", "", e
	}
	if wallet == host {
		pool = ""
	}
	return pool, wallet, nil
}
