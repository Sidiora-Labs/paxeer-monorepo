package sender

import (
	"context"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/risk"
	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"golang.org/x/sync/errgroup"
)

func (p *pilot) handleAgedPin(s bookState) error {
	p.repins++
	now := time.Now().UnixMilli()
	headAge := now - int64(s.Head.Timestamp)*1000
	priceAge := now - int64(s.Feed.TimestampMs)
	p.recordPinAge(s)
	if p.repins > 3 {
		return errExpiredApproval
	}
	fmt.Printf("repin=%d/3 head_age_ms=%d head_bound_ms=%d price_age_ms=%d price_bound_ms=%d\n", p.repins, headAge, pilotHeadBoundMS, priceAge, p.cfg.PriceSeconds*1000)
	return nil
}

// Split unreserved directional capacity across the missing levels. A fill
// consumes capacity on its side even after the filled order disappears.
func (p *pilot) room(s bookState, buy bool) (*big.Int, error) {
	price := s.Mark
	if s.Feed.IndexPrice.Cmp(price) > 0 {
		price = s.Feed.IndexPrice
	}
	// Leave 1% of the ceiling unused for mark movement as our own ladder rests.
	usd := new(big.Int).Mul(dollars(p.cfg.MaxPositionUSD), big.NewInt(9900))
	usd.Quo(usd, big.NewInt(10000+risk.Defaults().Delay))
	m := c.Seed()[0]
	base, err := m.Base(usd, price)
	if err != nil {
		return nil, err
	}
	if s.Position.SizeBase != nil && s.Position.IsLong == buy {
		base.Sub(base, s.Position.SizeBase)
	}
	slots := p.cfg.Levels
	for _, o := range s.Orders {
		if o.IsLong == buy {
			slots--
			base.Sub(base, new(big.Int).Sub(o.SizeBase, o.FilledBase))
		}
	}
	if slots <= 0 {
		return nil, ErrApproval
	}
	_, lot, err := m.Steps()
	if err != nil {
		return nil, err
	}
	base.Quo(base, big.NewInt(int64(slots)))
	return base.Mul(base.Quo(base, lot), lot), nil
}

func (p *pilot) addWindow(ctx context.Context, s bookState, steps []pilotStep) error {
	if !p.placementAvailable() {
		return nil
	}
	var candidates []pilotAttempt
	var prior []*Request
	taken := make(map[byte]uint64)
	for _, o := range s.Orders {
		taken[o.Cloid[9]] = o.Deadline
	}
	for _, step := range steps {
		if step.Old != (Client{}) {
			continue
		}
		room, err := p.room(s, step.Buy)
		if err != nil {
			return err
		}
		b, _ := amount(step.Base)
		if b.Cmp(room) > 0 {
			b = room
		}
		limit, _ := amount(step.Limit)
		if b.Sign() <= 0 || new(big.Int).Mul(b, limit).Cmp(new(big.Int).Mul(dollars(10), dollars(1))) < 0 {
			continue
		}
		deadline := quoteDeadline(p.cfg, time.Unix(int64(s.Head.Timestamp), 0), step.Level, taken)
		if deadline == 0 {
			continue
		}
		r := Request{Method: Place, Buy: step.Buy, Level: step.Level, Base: b.String(), Limit: step.Limit, Deadline: deadline, Priority: Renewal}
		if err = p.approve(s, r, prior...); err != nil {
			if errors.Is(err, errStaleApproval) {
				return p.handleAgedPin(s)
			}
			return err
		}
		prior = append(prior, &r)
		taken[step.Level] = deadline
		candidates = append(candidates, pilotAttempt{Epoch: p.state.Epoch, Intent: Envelope{Account: p.owner.Hex(), Chain: 125, To: c.Perps, Request: r, Client: step.New}})
	}
	if len(candidates) == 0 {
		return nil
	}
	if len(candidates) > p.cfg.MaxTransactions {
		return ErrBudget
	}
	var fee *big.Int
	var checks errgroup.Group
	checks.SetLimit(p.cfg.MaxOpen)
	checksStarted := time.Now()
	checks.Go(func() error {
		var err error
		fee, err = retryRead(ctx, func() (*big.Int, error) { return p.rpc.SuggestGasPrice(ctx) })
		return err
	})
	checks.Go(func() error { return p.nonce(ctx) })
	checks.Go(func() error {
		balance, e := retryRead(ctx, func() (*big.Int, error) { return p.rpc.BalanceAt(ctx, p.owner, nil) })
		if e != nil {
			return e
		}
		reserve := new(big.Int).Mul(new(big.Int).SetUint64(p.cfg.MaxWei), new(big.Int).SetUint64(p.cfg.MaxGas*uint64(4*p.cfg.Levels+5)))
		if balance.Cmp(reserve) < 0 {
			return errors.New("gas reserve")
		}
		return nil
	})
	if err := checks.Wait(); err != nil {
		p.addPhase(&p.stepChecks, checksStarted)
		return err
	}
	p.addPhase(&p.stepChecks, checksStarted)
	if fee.Sign() <= 0 || !fee.IsUint64() || fee.Uint64() > p.cfg.MaxWei {
		return ErrBudget
	}
	// Choose the largest step that fits before spending time on probes.
	for len(candidates) > 0 && !p.fits(ctx, s, 0, len(candidates)+p.waves(len(candidates))) {
		candidates = candidates[:len(candidates)-1]
	}
	if len(candidates) == 0 {
		fmt.Println("skip placement budget")
		return nil
	}
	probeStarted := time.Now()
	for i := range candidates {
		checks.Go(func() error {
			a := &candidates[i]
			e := &a.Intent
			e.Request.PriceWei, e.Request.Gas = fee.String(), p.cfg.MaxGas
			data, err := e.wire()
			if err != nil {
				return err
			}
			e.Digest = hash(data)
			dst := common.HexToAddress(c.Perps)
			_, err = retryRead(ctx, func() ([]byte, error) {
				return p.rpc.CallContract(ctx, ethereum.CallMsg{Gas: p.cfg.MaxGas, From: p.owner, To: &dst, GasPrice: fee, Data: data}, new(big.Int).SetUint64(uint64(s.Head.Number)))
			})
			if err != nil {
				if postOnlyCross(err) {
					e.Request.Gas = 0
					fmt.Printf("skip post-only cross level=%d buy=%t\n", e.Request.Level, e.Request.Buy)
					return nil
				}
				return fmt.Errorf("simulate placement: %w", err)
			}
			return nil
		})
	}
	if err := checks.Wait(); err != nil {
		p.addPhase(&p.stepProbe, probeStarted)
		return err
	}
	p.addPhase(&p.stepProbe, probeStarted)
	// Assign nonces only to successful probes. Journal the issued prefix so
	// interruption never requires broadcasting an unsent addition to recover.
	var signed []*types.Transaction
	var window []pilotAttempt
	start := len(p.state.Attempts)
	for _, a := range candidates {
		if a.Intent.Request.Gas == 0 {
			continue
		}
		// Discard unissued approvals and pin a new snapshot.
		if !s.fresh(p.cfg) {
			return p.handleAgedPin(s)
		}
		if ctx.Err() != nil || p.stopped() {
			return fmt.Errorf("placement revoked head_age_ms=%d price_age_ms=%d: %w", time.Now().UnixMilli()-int64(s.Head.Timestamp)*1000, time.Now().UnixMilli()-int64(s.Feed.TimestampMs), ErrApproval)
		}
		a.Intent.Nonce = p.state.Next + uint64(len(signed))
		tx, err := p.signAt(a.Intent, a.Intent.Nonce)
		if err != nil {
			return err
		}
		a.Hash = tx.Hash()
		signed = append(signed, tx)
		window = append(window, a)
	}
	var err error
	if len(window) == 0 {
		return nil
	}
	// Reserve and persist the complete signed window once. The send loop only
	// mutates receipt fields, so a restart can recover every handed nonce.
	start = len(p.state.Attempts)
	for _, a := range window {
		p.state.Owned[a.Intent.Client.String()] = true
		p.state.Attempts = append(p.state.Attempts, a)
	}
	if err = p.savePlacement(ctx); err != nil {
		// A placement whose journal did not become durable is withdrawn and
		// its client ids remain permanently consumed.
		for _, a := range p.state.Attempts[start:] {
			delete(p.state.Owned, a.Intent.Client.String())
		}
		p.state.Attempts = p.state.Attempts[:start]
		_ = p.saveIntent()
		if errors.Is(err, ErrApproval) || errors.Is(err, context.DeadlineExceeded) {
			p.placementBlockedSeq = p.lastJournalSeq
			return nil
		}
		return err
	}
	revoke := func(from int) error {
		for _, a := range p.state.Attempts[start+from:] {
			delete(p.state.Owned, a.Intent.Client.String())
		}
		p.state.Attempts = p.state.Attempts[:start+from]
		return p.saveIntent()
	}
	for i, a := range window {
		if !p.fits(ctx, s, i, len(window)-i) {
			if err = revoke(i); err != nil {
				return err
			}
			break
		}
		if ctx.Err() != nil || p.stopped() {
			if err = revoke(i); err != nil {
				return err
			}
			return ErrApproval
		}
		tx := signed[i]
		// Check again after the durable write and before every retry. Only
		// unissued or explicitly refused entries can be withdrawn here.
		for {
			if !p.fits(ctx, s, i, 1) || p.stopped() {
				if err = revoke(i); err != nil {
					return err
				}
				break
			}
			p.recordPinAge(s)
			sendStarted := time.Now()
			err = p.submit(context.WithValue(ctx, submission{}, true), tx, Place, func() bool {
				return p.fits(ctx, s, i, 1) && !p.stopped() && s.fresh(p.cfg) && uint64(time.Now().Unix()) < a.Intent.Request.Deadline
			})
			p.addPhase(&p.stepSend, sendStarted)
			p.stepLastSend = time.Now()
			p.stepWriteAtSend = p.stepWriteTotal
			p.stepSends++
			if err == nil {
				p.repins = 0
			}
			if !blockClosed(err) {
				break
			}
			select {
			case <-ctx.Done():
			case <-time.After(50 * time.Millisecond):
			}
		}
		if len(p.state.Attempts) == start+i {
			break
		}
		if err != nil && !strings.Contains(err.Error(), "held at submitted awaiting nonce") {
			if e := revoke(i + 1); e != nil {
				return e
			}
			return fmt.Errorf("ambiguous placement %s: %w", a.Hash, err)
		}
	}
	if start == len(p.state.Attempts) {
		return nil
	}
	err = p.finishWindow(ctx, p.state.Attempts[start:], false)
	if err != nil {
		return err
	}
	return nil
}

// rpc/send.go returns this only after both Accept calls report ErrLayerNotOpen.
// Transport errors and other server errors remain ambiguous.
func blockClosed(err error) bool {
	var e interface {
		error
		ErrorCode() int
	}
	return errors.As(err, &e) && e.ErrorCode() == -32000 && e.Error() == "no block is open; retry"
}
