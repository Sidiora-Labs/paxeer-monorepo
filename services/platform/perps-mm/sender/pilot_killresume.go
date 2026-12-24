package sender

import (
	"context"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/ethereum/go-ethereum/common/hexutil"
)

var errUnknownTransaction = errors.New("unknown transaction cannot be classified")

type rawBlockTransaction struct {
	From  string `json:"from"`
	Nonce string `json:"nonce"`
	To    string `json:"to"`
	Input string `json:"input"`
}

type rawBlock struct {
	Timestamp string                `json:"timestamp"`
	Txs       []rawBlockTransaction `json:"transactions"`
}

func (p *pilot) rememberUnknown(nonce uint64) bool {
	for _, n := range p.state.Unknown {
		if n == nonce {
			return false
		}
	}
	p.state.Unknown = append(p.state.Unknown, nonce)
	return true
}

func (p *pilot) bookUnknown(nonce uint64) {
	if !p.rememberUnknown(nonce) {
		return
	}
	capWei := new(big.Int).Mul(new(big.Int).SetUint64(p.cfg.MaxWei), new(big.Int).SetUint64(p.cfg.MaxGas))
	p.state.GasUSD.Add(p.state.GasUSD, capWei.Mul(capWei, big.NewInt(p.cfg.GasTokenUSD)))
}

func (p *pilot) nonceAtHeight(ctx context.Context, height uint64) (uint64, error) {
	var value hexutil.Uint64
	callCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	_, err := retryRead(callCtx, func() (struct{}, error) {
		return struct{}{}, p.rpc.Client().CallContext(callCtx, &value, "eth_getTransactionCount", p.owner, hexutil.EncodeUint64(height))
	})
	return uint64(value), err
}

func (p *pilot) findUnknownTransaction(ctx context.Context, nonce uint64, lower, upper uint64) (rawBlockTransaction, uint64, error) {
	if upper == 0 {
		return rawBlockTransaction{}, 0, errUnknownTransaction
	}
	if lower > upper {
		lower = 1
		if upper > 20000 {
			lower = upper - 20000
		}
	}
	checkUntil := time.Now().Add(10 * time.Second)
	for {
		count, err := p.nonceAtHeight(ctx, upper)
		if err == nil && count > nonce {
			break
		}
		if time.Now().After(checkUntil) {
			return rawBlockTransaction{}, 0, errUnknownTransaction
		}
		select {
		case <-ctx.Done():
			return rawBlockTransaction{}, 0, ctx.Err()
		case <-time.After(250 * time.Millisecond):
		}
	}
	lo, hi := lower, upper
	for lo < hi {
		mid := lo + (hi-lo)/2
		var count uint64
		for {
			var err error
			count, err = p.nonceAtHeight(ctx, mid)
			if err == nil {
				break
			}
			select {
			case <-ctx.Done():
				return rawBlockTransaction{}, 0, ctx.Err()
			case <-time.After(250 * time.Millisecond):
			}
		}
		if count > nonce {
			hi = mid
		} else {
			lo = mid + 1
		}
	}
	for {
		var block rawBlock
		callCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		_, err := retryRead(callCtx, func() (struct{}, error) {
			return struct{}{}, p.rpc.Client().CallContext(callCtx, &block, "eth_getBlockByNumber", hexutil.EncodeUint64(lo), true)
		})
		cancel()
		if err == nil {
			for _, tx := range block.Txs {
				n, ok := new(big.Int).SetString(strings.TrimPrefix(tx.Nonce, "0x"), 16)
				if ok && n.Uint64() == nonce && strings.EqualFold(tx.From, p.owner.Hex()) {
					return tx, lo, nil
				}
			}
			return rawBlockTransaction{}, 0, errUnknownTransaction
		}
		select {
		case <-ctx.Done():
			return rawBlockTransaction{}, 0, ctx.Err()
		case <-time.After(250 * time.Millisecond):
		}
	}
}

func isCancelInput(input string) bool {
	data, err := hexutil.Decode(input)
	if err != nil || len(data) < 4 {
		return false
	}
	probe, err := c.Venue.EncodeCall(c.CancelByCloidArgs{MarketId: new(big.Int), Cloid: Client{}})
	return err == nil && len(probe) >= 4 && string(data[:4]) == string(probe[:4])
}

func isPlaceInput(input string) bool {
	data, err := hexutil.Decode(input)
	if err != nil || len(data) < 4 {
		return false
	}
	probe, err := c.Venue.EncodeCall(c.PlaceOrderArgs{P: c.PlaceOrderArgsP{MarketId: new(big.Int)}})
	return err == nil && len(probe) >= 4 && string(data[:4]) == string(probe[:4])
}

// classifyUnknowns proves every unknown nonce from the pilot's own node.
func (p *pilot) classifyUnknowns(ctx context.Context, nonces []uint64) (int, error) {
	if len(nonces) == 0 {
		return 0, nil
	}
	if deadline, ok := ctx.Deadline(); !ok || time.Until(deadline) > time.Minute {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, time.Minute)
		defer cancel()
	}
	var head pilotHead
	var err error
	classifyUntil := time.Now().Add(time.Minute)
	for {
		head, err = headAt(ctx, p.rpc, "latest")
		if err == nil {
			break
		}
		if time.Now().After(classifyUntil) || p.stopped() {
			return 0, errUnknownTransaction
		}
		select {
		case <-ctx.Done():
			return 0, ctx.Err()
		case <-time.After(250 * time.Millisecond):
		}
	}
	placements := 0
	for _, nonce := range nonces {
		if p.stopped() {
			return 0, ErrStopped
		}
		lower := uint64(1)
		for i := len(p.state.Attempts) - 1; i >= 0; i-- {
			if p.state.Attempts[i].Block != 0 && p.state.Attempts[i].Intent.Nonce < nonce {
				lower = p.state.Attempts[i].Block
				break
			}
		}
		if lower == 1 {
			if uint64(head.Number) > 20000 {
				lower = uint64(head.Number) - 20000
			} else {
				lower = 1
			}
		}
		tx, _, err := p.findUnknownTransaction(ctx, nonce, lower, uint64(head.Number))
		if err != nil || !strings.EqualFold(tx.To, c.Perps) {
			return 0, errUnknownTransaction
		}
		if isPlaceInput(tx.Input) {
			placements++
		} else if !isCancelInput(tx.Input) {
			return 0, errUnknownTransaction
		}
	}
	return placements, nil
}

func (p *pilot) waitUnknownValidity(ctx context.Context, placements int) error {
	if placements == 0 {
		return nil
	}
	untilAt := p.processStarted.Add(time.Duration(p.cfg.QuoteSeconds+2) * time.Second)
	limitAt := time.Now().Add(time.Duration(p.cfg.QuoteSeconds+30) * time.Second)
	until := uint64(untilAt.Unix())
	failSince := time.Time{}
	for {
		if p.stopped() {
			return ErrStopped
		}
		if time.Now().After(limitAt) {
			return context.DeadlineExceeded
		}
		callCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		head, err := headAt(callCtx, p.rpc, "latest")
		cancel()
		if err != nil {
			if failSince.IsZero() {
				failSince = time.Now()
			}
			if time.Since(failSince) >= time.Minute {
				return err
			}
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(250 * time.Millisecond):
			}
			continue
		}
		failSince = time.Time{}
		if uint64(head.Timestamp) > until {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(250 * time.Millisecond):
		}
	}
}

func (p *pilot) nonceQuiet(ctx context.Context) error {
	quietSince := time.Time{}
	failSince := time.Time{}
	for {
		if p.stopped() {
			return ErrStopped
		}
		callCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		n, err := p.rpc.NonceAt(callCtx, p.owner, nil)
		cancel()
		if err != nil {
			if failSince.IsZero() {
				failSince = time.Now()
			}
			if time.Since(failSince) >= time.Minute {
				return err
			}
			quietSince = time.Time{}
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(250 * time.Millisecond):
			}
			continue
		}
		failSince = time.Time{}
		if n != p.state.Next {
			return fmt.Errorf("nonce moved from %d to %d", p.state.Next, n)
		}
		if quietSince.IsZero() {
			quietSince = time.Now()
		}
		if time.Since(quietSince) >= 3*time.Second {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(100 * time.Millisecond):
		}
	}
}
