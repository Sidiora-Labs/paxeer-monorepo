package l18

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"math/big"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// Reserve holds one transfer from the programme Treasury or the fixed
// operations wallet. The document cannot select a sender or override the
// programme's custody, adapter or caps.
type Reserve struct {
	Proof       string       `json:"proof"`
	Asset       string       `json:"asset"`
	FundedRaw   string       `json:"fundedRaw"`
	FirstDay    string       `json:"firstDay"`
	LastDay     string       `json:"lastDay,omitempty"`
	Allocations []Allocation `json:"allocations"`
}

type Allocation struct {
	Program  string `json:"program"`
	Version  string `json:"version"`
	DailyRaw string `json:"dailyRaw"`
}

type reserveState struct {
	today, tomorrow string
	short           [2]string
}

func (f *OperatorFeed) beforeAward(ctx context.Context, day string) error {
	state := f.state.Load()
	if state == nil || (state.tomorrow != "" && day > state.tomorrow) {
		if err := f.RunOnce(ctx); err != nil {
			return err
		}
		state = f.state.Load()
		if state == nil || (state.tomorrow != "" && day > state.tomorrow) {
			return ErrUnavailable
		}
	}
	return nil
}

// ReserveCheck is advisory. Exhaustion must not stop settlement or reads.
func (f *OperatorFeed) ReserveCheck(tomorrow bool) func(context.Context) error {
	return func(context.Context) error {
		state := f.state.Load()
		if state == nil {
			return ErrUnavailable
		}
		i := 0
		if tomorrow {
			i = 1
		}
		if state.short[i] != "" {
			return fmt.Errorf("reward funding shortfall: %s", state.short[i])
		}
		return nil
	}
}

func (f *OperatorFeed) publish(ctx context.Context, state *reserveState) {
	f.state.Store(state)
	for _, detail := range state.short {
		if detail != "" {
			slog.WarnContext(ctx, "reward reserve insufficient", "shortfall", detail)
		}
	}
}

// The unchanged document and file fast paths both pass here. No database
// reads or receipt checks on the settlement ticker within the same UTC day.
func (f *OperatorFeed) rollover(ctx context.Context) error {
	if len(f.reserves) == 0 || f.state.Load().today == f.now().UTC().Format(time.DateOnly) {
		return nil
	}
	ledger := *f.service.ledger
	tx, err := ledger.begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	ledger.batch = &payoutBatch{tx: tx, verified: make(map[Funding]bool)}
	state, err := f.allocate(ctx, &ledger, f.reserves, nil)
	if err != nil {
		return err
	}
	if err = tx.Commit(ctx); err != nil {
		return err
	}
	f.publish(ctx, state)
	return nil
}

type reserveSource struct {
	reserve Reserve
	left    *big.Int
}
type dailyBudget struct {
	program Program
	target  *big.Int
	sources []*reserveSource
}

// Lock before reading immutable draws. The lock covers different documents
// (e.g. an overlapping rollout with a top-up) and lasts through commit.
func (f *OperatorFeed) allocate(ctx context.Context, l *Ledger, reserves []Reserve, active map[string]bool) (*reserveState, error) {
	state := &reserveState{}
	if len(reserves) == 0 {
		return state, nil
	}
	tx := l.batch.tx
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, "reward-reserve:"+l.schema); err != nil {
		return nil, err
	}
	now := f.now().UTC()
	state.today = now.Format(time.DateOnly)
	state.tomorrow = now.AddDate(0, 0, 1).Format(time.DateOnly)
	since := state.today
	sources := map[string]*reserveSource{}
	budgets, err := f.bindReserves(ctx, tx, reserves, active, sources)
	if err != nil {
		return nil, err
	}
	for _, r := range reserves {
		if r.FirstDay < since {
			since = r.FirstDay
		}
	}
	existing, err := readDraws(ctx, tx, since, sources)
	if err != nil {
		return nil, err
	}
	for i, day := range []string{state.today, state.tomorrow} {
		for _, b := range budgets {
			p := b.program
			key := [3]string{p.ID, p.Version, day}
			funded := existing[key]
			if funded == nil {
				funded, err = b.draw(ctx, l, day)
				if err != nil {
					return nil, err
				}
			}
			if funded != nil && funded.Cmp(b.target) < 0 && !b.superseded(day, budgets) {
				state.short[i] += fmt.Sprintf("%s %s/%s fundedRaw=%s targetRaw=%s ", day, p.ID, p.Version, funded, b.target)
			}
		}
	}
	return state, nil
}

func (b *dailyBudget) superseded(day string, budgets []*dailyBudget) bool {
	var latest string
	for _, s := range b.sources {
		r := s.reserve
		// An exhausted reserve still covers its scheduled days.
		if r.FirstDay <= day && (r.LastDay == "" || day <= r.LastDay) {
			return false
		}
		latest = max(latest, r.FirstDay)
	}
	for _, other := range budgets {
		if other.program.ID != b.program.ID || other.program.Version == b.program.Version {
			continue
		}
		for _, s := range other.sources {
			if first := s.reserve.FirstDay; latest < first && first <= day {
				return true
			}
		}
	}
	return false
}

// bindReserves builds one daily target per programme and an ordered list
// of deposits that may cover it. Multiple programmes share each balance.
func (f *OperatorFeed) bindReserves(ctx context.Context, tx pgx.Tx, reserves []Reserve, active map[string]bool, sources map[string]*reserveSource) ([]*dailyBudget, error) {
	var budgets []*dailyBudget
	byProgram := map[[2]string]*dailyBudget{}
	for _, r := range reserves {
		n, err := amount(r.FundedRaw)
		if err != nil || n.Sign() == 0 || !hash.MatchString(r.Proof) || r.Asset != USDL || !validDay(r.FirstDay) || (r.LastDay != "" && (!validDay(r.LastDay) || r.LastDay < r.FirstDay)) || len(r.Allocations) == 0 || len(r.Allocations) > 64 {
			return nil, ErrInvalid
		}
		src := &reserveSource{r, n}
		sources[r.Proof] = src
		var programs []Program
		for _, a := range r.Allocations {
			p, err := f.service.authority.Program(a.Program, a.Version)
			if err != nil {
				return nil, err
			}
			if !address.MatchString(p.Treasury) || !address.MatchString(p.Custody) || p.Asset != r.Asset {
				return nil, ErrInvalid
			}
			if len(programs) > 0 {
				first := programs[0]
				if p.Treasury != first.Treasury || p.Custody != first.Custody || p.Adapter != first.Adapter || p.AdapterCodeHash != first.AdapterCodeHash {
					return nil, ErrConflict
				}
			}
			programs = append(programs, p)
			target, err := amount(a.DailyRaw)
			if err != nil || target.Sign() == 0 {
				return nil, ErrInvalid
			}
			cap, err := amount(p.DailyCapRaw)
			if err != nil {
				return nil, err
			}
			if target.Cmp(cap) > 0 {
				target = cap
			}
			key := [2]string{p.ID, p.Version}
			b := byProgram[key]
			if b == nil {
				b = &dailyBudget{program: p, target: target}
				byProgram[key] = b
				budgets = append(budgets, b)
			} else if b.target.Cmp(target) != 0 || b.sources[len(b.sources)-1] == src {
				return nil, ErrConflict
			}
			b.sources = append(b.sources, src)
			if active != nil {
				active[p.ID] = true
				if p.CashbackBPS > 0 && p.CashbackStartHeight != "" {
					active[""] = true
				}
			}
		}
		// Share the dated proof namespace. An identical restart resumes the
		// existing deposit, while a changed schedule or deployment conflicts.
		digestPrograms := make([]Program, len(programs))
		copy(digestPrograms, programs)
		for i := range digestPrograms {
			digestPrograms[i].CashbackEndHeight = ""
		}
		duplicate, err := inbox(ctx, tx, "fund:"+r.Proof, struct {
			Reserve  Reserve
			Programs []Program
		}{r, digestPrograms})
		if err != nil {
			return nil, err
		}
		if !duplicate {
			// Bound external work while holding the proof claim.
			bounded, cancel := context.WithTimeout(ctx, 10*time.Second)
			senders := []string{programs[0].Treasury, operationsWallet}
			err = f.service.authority.verifyDeposit(bounded, programs[0], r.Proof, r.FundedRaw, "", r.FirstDay, senders)
			cancel()
			if err != nil {
				return nil, err
			}
		}
	}
	return budgets, nil
}

// Each unique funding proof contains its allocation ID and a JSON map of
// transfer hash to raw draw. Count the entire allocation, including amounts
// not yet reserved by awards. Dated and split proofs have no reserve prefix.
func readDraws(ctx context.Context, tx pgx.Tx, since string, sources map[string]*reserveSource) (map[[3]string]*big.Int, error) {
	rows, err := tx.Query(ctx, `SELECT program,version,day,proof,funded::text FROM l18_funding WHERE asset=$1 AND day >= $2`, USDL, since)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	existing := map[[3]string]*big.Int{}
	for rows.Next() {
		var program, version, proof, raw string
		var date time.Time
		if err = rows.Scan(&program, &version, &date, &proof, &raw); err != nil {
			return nil, err
		}
		funded, err := amount(raw)
		if err != nil {
			return nil, err
		}
		existing[[3]string{program, version, date.Format(time.DateOnly)}] = funded
		if !strings.HasPrefix(proof, "reserve:") {
			continue
		}
		_, data, ok := strings.Cut(strings.TrimPrefix(proof, "reserve:"), ":")
		var draws map[string]string
		if !ok || json.Unmarshal([]byte(data), &draws) != nil {
			return nil, ErrConflict
		}
		total := new(big.Int)
		for hash, value := range draws {
			n, err := amount(value)
			if err != nil {
				return nil, err
			}
			total.Add(total, n)
			if s := sources[hash]; s != nil && s.left.Sub(s.left, n).Sign() < 0 {
				return nil, ErrConflict
			}
		}
		if total.Cmp(funded) != 0 {
			return nil, ErrConflict
		}
	}
	return existing, rows.Err()
}

// Document order breaks ties on the last partial day. Overlapping top-ups
// fill the same target and never create a second row.
func (b *dailyBudget) draw(ctx context.Context, l *Ledger, day string) (*big.Int, error) {
	draws := map[string]string{}
	total := new(big.Int)
	started := false
	for _, s := range b.sources {
		r := s.reserve
		if day < r.FirstDay {
			continue
		}
		started = true
		if (r.LastDay != "" && day > r.LastDay) || s.left.Sign() == 0 {
			continue
		}
		n := new(big.Int).Sub(b.target, total)
		if n.Sign() == 0 {
			break
		}
		if n.Cmp(s.left) > 0 {
			n.Set(s.left)
		}
		draws[r.Proof] = n.String()
		s.left.Sub(s.left, n)
		total.Add(total, n)
	}
	if !started {
		return nil, nil
	}
	if total.Sign() == 0 {
		return total, nil
	}
	p := b.program
	data, err := json.Marshal(draws)
	if err != nil {
		return nil, err
	}
	proof := "reserve:" + fingerprint([]string{p.ID, p.Version, day, p.Asset}) + ":" + string(data)
	row := Funding{Program: p.ID, Version: p.Version, Day: day, Asset: p.Asset, Treasury: p.Treasury, Adapter: p.Adapter, Proof: proof, FundedRaw: total.String(), DailyCapRaw: p.DailyCapRaw, BeneficiaryCapRaw: p.BeneficiaryCapRaw}
	l.batch.verified[row] = true
	return total, l.Fund(ctx, row)
}
