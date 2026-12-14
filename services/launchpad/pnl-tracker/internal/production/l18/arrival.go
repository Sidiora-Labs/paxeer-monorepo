package l18

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

var (
	ErrSelfInvite    = errors.New("self invite")
	ErrAlreadyBound  = errors.New("already bound")
	ErrInviteExpired = errors.New("invite expired")
	ErrAlreadyTraded = errors.New("already traded")
)

type Arrival struct {
	ID        string `json:"arrivalId"`
	Inviter   string `json:"inviter"`
	ExpiresAt int64  `json:"expiresAt"`
}

// RecordArrival accepts only campaign links. The random request UUID identifies
// one anonymous click. It conveys neither wallet identity nor consent.
func (a *Attribution) RecordArrival(ctx context.Context, id, code string) (Arrival, error) {
	if !requestUUID.MatchString(id) || len(code) != 12 {
		return Arrival{}, ErrInvalid
	}
	tx, err := a.ledger.begin(ctx)
	if err != nil {
		return Arrival{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var referrer string
	if err = tx.QueryRow(ctx, `SELECT beneficiary FROM l18_referral_codes WHERE campaign=$1 AND short_code=$2`, a.campaign, code).Scan(&referrer); err != nil {
		return Arrival{}, err
	}
	if _, err = wallet(referrer); err != nil {
		return Arrival{}, ErrUnavailable
	}
	now := a.now().UTC()
	actor := "arrival:" + a.version
	_, err = tx.Exec(ctx, `INSERT INTO l18_analytics(identity,campaign,actor,day,short_code,kind,created_at)
 VALUES($1,$2,$3,$4,$5,'click',$6) ON CONFLICT DO NOTHING`, id, a.campaign, actor, now.Format("2006-01-02"), code, now)
	if err != nil {
		return Arrival{}, err
	}
	var at time.Time
	err = tx.QueryRow(ctx, `SELECT created_at FROM l18_analytics WHERE identity=$1 AND campaign=$2 AND actor=$3 AND short_code=$4 AND kind='click'`, id, a.campaign, actor, code).Scan(&at)
	if errors.Is(err, pgx.ErrNoRows) {
		return Arrival{}, ErrConflict
	}
	if err != nil {
		return Arrival{}, err
	}
	return Arrival{id, referrer[:6] + "…" + referrer[len(referrer)-4:], at.Add(AttributionWindow).Unix()}, tx.Commit(ctx)
}

// claimArrival runs under the binding's account lock. A refusal rolls back
// the single-use claim, consent and binding together.
func (a *Attribution) claimArrival(ctx context.Context, tx pgx.Tx, id, who string, now int64) (*Click, error) {
	var click Click
	var at time.Time
	err := tx.QueryRow(ctx, `SELECT c.beneficiary,x.created_at FROM l18_analytics x
 JOIN l18_referral_codes c USING(campaign,short_code)
 WHERE x.identity=$1 AND x.campaign=$2 AND x.actor=$3 AND x.kind='click'`, id, a.campaign, "arrival:"+a.version).Scan(&click.Referrer, &at)
	if err != nil {
		return nil, err
	}
	click.IssuedAt, click.Nonce = at.Unix(), id
	if click.IssuedAt > now || now > at.Add(AttributionWindow).Unix() {
		return nil, ErrInviteExpired
	}
	if click.Referrer == who {
		return nil, ErrSelfInvite
	}
	var traded bool
	if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM indexer.indexer_accounting_fills_v1
 WHERE chain_id=125 AND payload->'attribution'->>'trader'=$1)`, who).Scan(&traded); err != nil {
		return nil, err
	}
	if traded {
		return nil, ErrAlreadyTraded
	}
	duplicate, err := inbox(ctx, tx, "arrival:"+id, who)
	if err != nil {
		return nil, err
	}
	if duplicate {
		return nil, ErrConflict
	}
	return &click, nil
}
