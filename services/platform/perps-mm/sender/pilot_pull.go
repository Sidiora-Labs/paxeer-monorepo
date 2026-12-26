package sender

import (
	"context"
	"errors"
	"fmt"
	"math/big"
	"sync"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/core/types"
	"golang.org/x/sync/errgroup"
)

// Persist the whole contiguous window before the first network write. Never
// estimate individual cancels: a concurrent fill must not strand later nonces.
func (p *pilot) cancelWindow(ctx context.Context, orders []c.GetOrderDetailsResultDetails) error {
	if len(orders) == 0 || (!p.state.Pulling && !sameLevel(orders)) {
		return ErrInvalid
	}
	var fee *big.Int
	var preflight errgroup.Group
	preflight.SetLimit(p.cfg.MaxOpen)
	checksStarted := time.Now()
	preflight.Go(func() error { return p.nonce(ctx) })
	preflight.Go(func() error {
		var e error
		fee, e = retryRead(ctx, func() (*big.Int, error) { return p.rpc.SuggestGasPrice(ctx) })
		return e
	})
	if err := preflight.Wait(); err != nil {
		p.addPhase(&p.stepChecks, checksStarted)
		return err
	}
	p.addPhase(&p.stepChecks, checksStarted)
	if fee.Sign() <= 0 || !fee.IsUint64() || fee.Uint64() > p.cfg.MaxWei {
		return ErrBudget
	}
	window := make([]pilotAttempt, 0, len(orders))
	for i, o := range orders {
		e := cancelPilot(o)
		e.Chain, e.To, e.Account, e.Nonce = 125, c.Perps, p.owner.Hex(), p.state.Next+uint64(i)
		e.Request.Gas, e.Request.PriceWei = min(120000, p.cfg.MaxGas), fee.String()
		data, err := e.wire()
		if err != nil {
			return err
		}
		e.Digest = hash(data)
		tx, err := p.signAt(e, p.state.Next+uint64(i))
		if err != nil {
			return err
		}
		window = append(window, pilotAttempt{Intent: e, Epoch: p.state.Epoch, Hash: tx.Hash()})
	}
	p.state.Attempts = append(p.state.Attempts, window...)
	if err := p.saveIntent(); err != nil {
		return err
	}
	return p.finishWindow(ctx, p.state.Attempts[len(p.state.Attempts)-len(window):], true)
}

func sameLevel(orders []c.GetOrderDetailsResultDetails) bool {
	level := orders[0].Cloid[9]
	for _, o := range orders[1:] {
		if o.Cloid[9] != level {
			return false
		}
	}
	return true
}

func slicesContainsTrue(values []bool) bool {
	for _, value := range values {
		if value {
			return true
		}
	}
	return false
}

var errNonceWindow = errors.New("nonce outside nonce window")

// A worker owns one signed nonce, including its retries. Only the committed
// prefix can retire workers. The caller still verifies every receipt by hash.
func (p *pilot) sendCancelWindow(ctx context.Context, txs []*types.Transaction, poll func(context.Context) (uint64, error)) error {
	first := txs[0].Nonce()
	end := first + uint64(len(txs))
	var workers sync.WaitGroup
	stops := make([]context.CancelFunc, 0, len(txs))
	defer func() {
		for _, stop := range stops {
			stop()
		}
		workers.Wait()
	}()

	// Count the union of active RPC intervals even when retries overlap.
	var mu sync.Mutex
	var opened time.Time
	active := 0
	for _, tx := range txs {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		attempt, stop := context.WithCancel(ctx)
		stops = append(stops, stop)
		written := new(sync.WaitGroup)
		written.Add(1)
		if p.sendRPC != nil {
			written.Add(1)
		}
		workers.Go(func() {
			gate := written
			for {
				mu.Lock()
				if active == 0 {
					opened = time.Now()
				}
				active++
				p.stepSends++
				mu.Unlock()
				err, _ := p.sendCancelOrdered(attempt, tx, 1500*time.Millisecond, gate)
				gate = nil
				mu.Lock()
				active--
				if active == 0 {
					p.addPhase(&p.stepSend, opened)
					p.stepLastSend = time.Now()
					p.stepWriteAtSend = p.stepWriteTotal
				}
				if err == nil && p.afterSend != nil {
					p.afterSend()
				}
				mu.Unlock()

				// Reoffer a refused nonce promptly even if another request
				// remains silent. Allow time for accepted writes to mine.
				delay := 400 * time.Millisecond
				if err != nil && !submissionUnanswered(err) {
					delay = 80 * time.Millisecond
				}
				select {
				case <-attempt.Done():
					return
				case <-time.After(delay):
				}
			}
		})
		written.Wait()
	}

	next := first
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(45 * time.Millisecond):
		}
		n, err := poll(ctx)
		if err == errNonceWindow {
			return err
		}
		if err != nil || n < next {
			// A failed read or lagging node cannot undo a mined prefix.
			continue
		}
		for next < n {
			stops[next-first]()
			next++
		}
		if n == end {
			return nil
		}
	}
}

// Recover by hash, including when killed after admission of a prefix.
// Admission is ordered. No receipt wait occurs between submissions.
func (p *pilot) finishWindow(ctx context.Context, w []pilotAttempt, fresh bool) (err error) {
	ctx = context.WithValue(ctx, retryUntil{}, time.Time{})
	placing := w[0].Intent.Request.Method == Place
	first := p.state.Next
	started := time.Now()
	committed := first
	committedKnown := false
	defer func() {
		if errors.Is(err, context.DeadlineExceeded) {
			printUnsettled(w, committed, committedKnown, time.Since(started))
		}
	}()
	txs := make([]*types.Transaction, len(w))
	for i, a := range w {
		if a.Intent.Request.Method != w[0].Intent.Request.Method || a.Block != 0 {
			return ErrInvalid
		}
		tx, err := p.signAt(a.Intent, first+uint64(i))
		if err != nil || tx.Hash() != a.Hash {
			return errors.New("invalid nonce window")
		}
		txs[i] = tx
	}
	end := first + uint64(len(w))
	readNonce := func(ctx context.Context) (uint64, error) {
		n, err := retryRead(ctx, func() (uint64, error) { return p.rpc.NonceAt(ctx, p.owner, nil) })
		if err != nil {
			return 0, err
		}
		// Validate against the whole window, even when resuming a suffix.
		if n < first || n > end {
			return 0, errNonceWindow
		}
		committed, committedKnown = max(committed, n), true
		return n, nil
	}
	if !fresh {
		if _, err := readNonce(ctx); err != nil {
			return err
		}
	}
	if !placing && committed < end {
		sendCtx, cancel := p.cancelContext(ctx, len(w))
		err = p.sendCancelWindow(sendCtx, txs[committed-first:], readNonce)
		cancel()
		if errors.Is(err, context.DeadlineExceeded) && ctx.Err() == nil {
			// All senders have joined. Spend only the nonce read in the
			// reserve to check for mining during the last interrupted poll.
			_, read, _ := p.timing.stats()
			final, stop := context.WithTimeout(ctx, read+50*time.Millisecond)
			if _, readErr := readNonce(final); readErr == errNonceWindow {
				err = readErr
			} else if readErr == nil && committed == end {
				err = nil
			}
			stop()
		}
		if err != nil {
			return err
		}
	}
	// Never replay a placement after an interruption or an ambiguous write.
	for committed != end {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(45 * time.Millisecond):
		}
		if _, err := readNonce(ctx); err != nil {
			return err
		}
	}
	receipts := make([]*types.Receipt, len(w))
	won := make([]*pilotAttempt, len(w))
	lost := make([]bool, len(w))
	var g errgroup.Group
	g.SetLimit(p.cfg.MaxOpen)
	for i := range w {
		i := i
		g.Go(func() error {
			hash := w[i].Hash
			var candidate *pilotAttempt
			deadline := time.Now().Add(2 * time.Second)
			var r *types.Receipt
			var err error
			for {
				r, err = retryRead(ctx, func() (*types.Receipt, error) { return p.rpc.TransactionReceipt(ctx, hash) })
				if !errors.Is(err, ethereum.NotFound) {
					break
				}
				if len(p.state.Withdrawn) != 0 {
					for j := range p.state.Withdrawn {
						if p.state.Withdrawn[j].Intent.Nonce == w[i].Intent.Nonce {
							copy := cloneAttempt(p.state.Withdrawn[j])
							candidate = &copy
							r, err = retryRead(ctx, func() (*types.Receipt, error) { return p.rpc.TransactionReceipt(ctx, candidate.Hash) })
							if err == nil {
								hash = candidate.Hash
								won[i] = candidate
							}
							break
						}
					}
				}
				if err == nil || !errors.Is(err, ethereum.NotFound) || time.Now().After(deadline) {
					break
				}
				select {
				case <-ctx.Done():
					return ctx.Err()
				case <-time.After(100 * time.Millisecond):
				}
			}
			if placing && errors.Is(err, ethereum.NotFound) {
				return err
			}
			if errors.Is(err, ethereum.NotFound) {
				lost[i] = true
				return nil
			}
			if err != nil {
				return err
			}
			if r.TxHash != hash || r.BlockNumber == nil || r.BlockNumber.Sign() <= 0 || r.EffectiveGasPrice == nil {
				return errors.New("invalid window receipt")
			}
			receipts[i] = r
			return nil
		})
	}
	if err := g.Wait(); err != nil {
		return err
	}
	blocks := map[uint64]bool{}
	for _, r := range receipts {
		if r == nil {
			continue
		}
		n := r.BlockNumber.Uint64()
		if blocks[n] {
			continue
		}
		blocks[n] = true
		g.Go(func() error {
			h, err := headAt(ctx, p.rpc, hexutil.EncodeUint64(n))
			if err != nil {
				return err
			}
			for _, v := range receipts {
				if v == nil {
					continue
				}
				if v.BlockNumber.Uint64() == n && v.BlockHash != h.Hash {
					return errors.New("noncanonical receipt")
				}
			}
			return nil
		})
	}
	if err := g.Wait(); err != nil {
		return err
	}
	reverted := false
	settled := make([]pilotAttempt, 0, len(w))
	for i, r := range receipts {
		if lost[i] {
			p.state.ExpiredUncommitted = append(p.state.ExpiredUncommitted, w[i])
			p.bookUnknown(w[i].Intent.Nonce)
			fmt.Printf("lost nonce=%d\n", w[i].Intent.Nonce)
			continue
		}
		if won[i] != nil {
			w[i] = *won[i]
		}
		a := &w[i]
		a.Block, a.BlockHash, a.Used, a.EffectiveWei, a.Reverted = r.BlockNumber.Uint64(), r.BlockHash, r.GasUsed, r.EffectiveGasPrice, r.Status != 1
		if a.Reverted {
			reverted = true
			fmt.Printf("revert method=%s nonce=%d hash=%s\n", a.Intent.Request.Method, a.Intent.Nonce, a.Hash)
			if placing {
				p.stop("placement revert")
			}
		}
		cost := new(big.Int).Mul(r.EffectiveGasPrice, new(big.Int).SetUint64(r.GasUsed))
		p.state.GasUSD.Add(p.state.GasUSD, cost.Mul(cost, big.NewInt(p.cfg.GasTokenUSD)))
		settled = append(settled, *a)
	}
	p.state.Resting = nil
	p.state.Next = end
	if slicesContainsTrue(lost) {
		prefix := len(p.state.Attempts) - len(w)
		kept := append([]pilotAttempt(nil), p.state.Attempts[:prefix]...)
		p.state.Attempts = append(kept, settled...)
		for _, withdrawn := range p.state.Withdrawn {
			found := false
			for _, done := range settled {
				if done.Intent.Nonce == withdrawn.Intent.Nonce && done.Hash == withdrawn.Hash {
					found = true
					break
				}
			}
			if !found {
				p.state.ExpiredUncommitted = append(p.state.ExpiredUncommitted, withdrawn)
			}
		}
		p.state.Withdrawn = nil
		p.stop("journal behind chain")
		return p.saveIntent()
	}
	if len(p.state.Withdrawn) != 0 {
		kept := make([]pilotAttempt, 0, len(p.state.Withdrawn))
		for _, withdrawn := range p.state.Withdrawn {
			if withdrawn.Intent.Nonce >= end {
				kept = append(kept, withdrawn)
				continue
			}
			won := false
			for _, settled := range w {
				if settled.Intent.Nonce == withdrawn.Intent.Nonce && settled.Hash == withdrawn.Hash {
					won = true
					break
				}
			}
			if !won {
				p.state.ExpiredUncommitted = append(p.state.ExpiredUncommitted, withdrawn)
			}
		}
		p.state.Withdrawn = kept
	}
	if p.state.Halt != "" || reverted {
		return p.saveIntent()
	}
	return p.saveBackground()
}

func printUnsettled(w []pilotAttempt, committed uint64, committedKnown bool, elapsed time.Duration) {
	line, ok := formatUnsettled(w, committed, committedKnown, elapsed)
	if ok {
		fmt.Println(line)
	}
}

func formatUnsettled(w []pilotAttempt, committed uint64, committedKnown bool, elapsed time.Duration) (string, bool) {
	method := ""
	var first uint64
	count := 0
	for _, a := range w {
		if a.Block != 0 {
			continue
		}
		if count == 0 {
			first = a.Intent.Nonce
		}
		count++
		kind := "mixed"
		switch a.Intent.Request.Method {
		case CancelClient, Cancel:
			kind = "cancel"
		case Place:
			kind = "place"
		}
		if method == "" {
			method = kind
		} else if method != kind {
			method = "mixed"
		}
	}
	if count == 0 {
		return "", false
	}
	committedValue := "unknown"
	if committedKnown {
		committedValue = fmt.Sprint(committed)
	}
	return fmt.Sprintf("unsettled method=%s first_nonce=%d count=%d committed=%s elapsed_ms=%d", method, first, count, committedValue, elapsed.Milliseconds()), true
}
