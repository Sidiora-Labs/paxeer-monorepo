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
	var candidates []pilotAttempt
	var prior []*Request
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
		r := Request{Method: Place, Buy: step.Buy, Level: step.Level, Base: b.String(), Limit: step.Limit, Deadline: uint64(s.Head.Timestamp) + p.cfg.QuoteSeconds, Priority: Renewal}
		if err = p.approve(s, r, prior...); err != nil {
			return err
		}
		prior = append(prior, &r)
		candidates = append(candidates, pilotAttempt{Epoch: p.state.Epoch, Intent: Envelope{Account: p.owner.Hex(), Chain: 125, To: c.Perps, Request: r, Client: step.New}})
	}
	if len(candidates) == 0 {
		return nil
	}
	if len(candidates) > p.cfg.MaxTransactions {
		return ErrBudget
	}
	fee, err := p.rpc.SuggestGasPrice(ctx)
	if err != nil {
		return err
	}
	if fee.Sign() <= 0 || !fee.IsUint64() || fee.Uint64() > p.cfg.MaxWei {
		return ErrBudget
	}
	var checks errgroup.Group
	checks.SetLimit(6)
	checks.Go(func() error { return p.nonce(ctx) })
	checks.Go(func() error {
		balance, e := p.rpc.BalanceAt(ctx, p.owner, nil)
		if e != nil {
			return e
		}
		reserve := new(big.Int).Mul(new(big.Int).SetUint64(p.cfg.MaxWei), new(big.Int).SetUint64(p.cfg.MaxGas*uint64(4*p.cfg.Levels+5)))
		if balance.Cmp(reserve) < 0 {
			return errors.New("gas reserve")
		}
		return nil
	})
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
			_, err = p.rpc.CallContract(ctx, ethereum.CallMsg{Gas: p.cfg.MaxGas, From: p.owner, To: &dst, GasPrice: fee, Data: data}, new(big.Int).SetUint64(uint64(s.Head.Number)))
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
	if err = checks.Wait(); err != nil {
		return err
	}
	// Assign nonces only to successful probes. Journal the issued prefix so
	// interruption never requires broadcasting an unsent addition to recover.
	var signed []*types.Transaction
	var window []pilotAttempt
	start := len(p.state.Attempts)
	for _, a := range candidates {
		if a.Intent.Request.Gas == 0 {
			continue
		}
		if ctx.Err() != nil || p.stopped() || !s.fresh(p.cfg) {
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
	for i, a := range window {
		if ctx.Err() != nil || p.stopped() || time.Now().UnixMilli() > int64(s.Feed.TimestampMs+p.cfg.PriceSeconds*1000) {
			return ErrApproval
		}
		tx := signed[i]
		p.state.Owned[a.Intent.Client.String()] = true
		p.state.Attempts = append(p.state.Attempts, a)
		if err = p.save(); err != nil {
			return err
		}
		// A held submission still commits once the sequencer processes its predecessor.
		if err = p.rpc.SendTransaction(ctx, tx); err != nil && !strings.Contains(err.Error(), "held at submitted awaiting nonce") {
			return fmt.Errorf("ambiguous placement %s: %w", a.Hash, err)
		}
	}
	if start == len(p.state.Attempts) {
		return nil
	}
	return p.finishWindow(ctx, p.state.Attempts[start:], false)
}
