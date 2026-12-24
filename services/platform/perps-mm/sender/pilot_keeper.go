package sender

import (
	"context"
	"crypto/ecdsa"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"sort"
	"sync"
	"syscall"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/ethclient"
	gethrpc "github.com/ethereum/go-ethereum/rpc"
)

// RunKept runs serve as a child and drains its account after the child exits.
// The key is parsed before Start so the child may safely remove its file.
func RunKept(ctx context.Context, cfg PilotConfig, child *exec.Cmd) error {
	key, err := keeperLoadKey(cfg)
	if err != nil {
		return err
	}
	if child == nil {
		return ErrInvalid
	}
	if child.SysProcAttr == nil {
		child.SysProcAttr = &syscall.SysProcAttr{}
	}
	if child.Stdout == nil {
		child.Stdout = os.Stdout
	}
	if child.Stderr == nil {
		child.Stderr = os.Stderr
	}
	child.SysProcAttr.Pdeathsig = syscall.SIGTERM
	runtime.LockOSThread()
	if err := child.Start(); err != nil {
		runtime.UnlockOSThread()
		return err
	}
	// A child should be the first process reclaimed under memory pressure.
	_ = os.WriteFile(fmt.Sprintf("/proc/%d/oom_score_adj", child.Process.Pid), []byte("500"), 0600)

	signals := make(chan os.Signal, 2)
	signal.Notify(signals, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(signals)
	forward := func(sig os.Signal) {
		_ = child.Process.Signal(sig)
	}
	done := make(chan error, 1)
	go func() { done <- child.Wait() }()
	var childErr error
	select {
	case childErr = <-done:
	case sig := <-signals:
		forward(sig)
		childErr = <-done
	case <-ctx.Done():
		forward(syscall.SIGTERM)
		childErr = <-done
	}
	runtime.UnlockOSThread()

	incident := keeperIncident(childErr)
	if err := keeperDrain(context.WithoutCancel(ctx), cfg, key, incident, time.Now()); err != nil {
		return err
	}
	if childErr != nil {
		return childErr
	}
	return nil
}

func keeperLoadKey(cfg PilotConfig) (*ecdsa.PrivateKey, error) {
	f, err := privateFile(cfg.KeyFile)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	key, err := pilotKey(f)
	if err != nil {
		return nil, err
	}
	if crypto.PubkeyToAddress(key.PublicKey) != common.HexToAddress(cfg.Account) {
		return nil, errors.New("wrong pilot key")
	}
	return key, nil
}

func keeperIncident(err error) string {
	if err == nil {
		return "exit code=0"
	}
	var exit *exec.ExitError
	if errors.As(err, &exit) {
		if status, ok := exit.Sys().(syscall.WaitStatus); ok && status.Signaled() {
			return "signal=" + status.Signal().String()
		}
		return fmt.Sprintf("exit code=%d", exit.ExitCode())
	}
	return "exit code=1"
}

func keeperDrain(parent context.Context, cfg PilotConfig, key *ecdsa.PrivateKey, incident string, childEnded time.Time) error {
	ctx, cancel := context.WithTimeout(parent, 70*time.Second)
	defer cancel()
	primaryConn, err := gethrpc.DialOptions(ctx, cfg.RPC, gethrpc.WithHTTPClient(&http.Client{Timeout: 1500 * time.Millisecond}))
	if err != nil {
		return err
	}
	primary := ethclient.NewClient(primaryConn)
	defer primary.Close()
	var secondary *ethclient.Client
	if cfg.SendRPC != "" && cfg.SendRPC != cfg.RPC {
		secondCtx, secondCancel := context.WithTimeout(ctx, 2*time.Second)
		if conn, dialErr := gethrpc.DialOptions(secondCtx, cfg.SendRPC, gethrpc.WithHTTPClient(&http.Client{Timeout: 1500 * time.Millisecond})); dialErr == nil {
			secondary = ethclient.NewClient(conn)
		} else {
			_ = dialErr
		}
		secondCancel()
		if secondary != nil {
			defer secondary.Close()
		}
	}
	dir, err := os.Open(cfg.Directory)
	if err != nil {
		return err
	}
	defer dir.Close()
	p := &pilot{cfg: cfg, dir: dir, rpc: primary, sendRPC: secondary, sendMu: new(sync.Mutex), keeperReadMu: new(sync.Mutex), key: key, owner: common.HexToAddress(cfg.Account), timing: new(pilotTiming), keeper: true, journalLock: new(sync.Mutex)}
	if raw, readErr := os.ReadFile(filepath.Join(cfg.Directory, "journal.json")); readErr == nil {
		_ = json.Unmarshal(raw, &p.state)
	}
	if p.state.Owned == nil {
		p.state.Owned = map[string]bool{}
	}
	if p.state.GasUSD == nil {
		p.state.GasUSD = new(big.Int)
	}
	if p.state.Open == nil {
		p.state.Open = new(big.Int)
	}
	if p.state.Peak == nil {
		p.state.Peak = new(big.Int)
	}

	pending := make(map[uint64]*types.Transaction)
	pendingClient := make(map[Client]uint64)
	lastNonce := uint64(0)
	quietSince := time.Time{}
	zeroAt := time.Time{}
	cancels := 0
	announced := false
	lastPendingSend := make(map[uint64]time.Time)
	lastOrders := -1
	for {
		if ctx.Err() != nil {
			if lastOrders < 0 {
				return fmt.Errorf("keeper gave up orders=unknown: %w", ctx.Err())
			}
			return fmt.Errorf("keeper gave up orders=%d: %w", lastOrders, ctx.Err())
		}
		s, err := keeperSnapshot(ctx, p)
		if err != nil {
			time.Sleep(100 * time.Millisecond)
			continue
		}
		lastOrders = len(s.Orders)
		var nonce uint64
		var fee *big.Int
		var nonceErr, feeErr error
		var reads sync.WaitGroup
		reads.Add(1)
		go func() { defer reads.Done(); nonce, nonceErr = keeperNonce(ctx, p, uint64(s.Head.Number)) }()
		if len(s.Orders) > 0 {
			reads.Add(1)
			go func() { defer reads.Done(); fee, feeErr = keeperFee(ctx, p) }()
		}
		reads.Wait()
		if nonceErr != nil {
			time.Sleep(100 * time.Millisecond)
			continue
		}
		for n := range pending {
			if n < nonce {
				delete(pending, n)
			}
		}
		if nonce != lastNonce {
			lastNonce, quietSince, zeroAt = nonce, time.Time{}, time.Time{}
		}
		if len(s.Orders) > 0 && !announced {
			fmt.Printf("halt=\"process gone\" incident=keeper %s orders=%d\n", incident, len(s.Orders))
			announced = true
		}
		if len(s.Orders) == 0 {
			if quietSince.IsZero() {
				quietSince = time.Now()
				zeroAt = quietSince
			}
			if time.Since(quietSince) >= 3*time.Second {
				inventory := "0"
				if port, portErr := p.portfolio(s); portErr == nil && len(port.Markets) > 0 {
					inventory = port.Markets[0].Q.String()
				}
				fmt.Printf("halt verified zero height=%d inventory=%s\n", s.Head.Number, inventory)
				fmt.Printf("keeper done cancels=%d last_gone_s=%.1f\n", cancels, zeroAt.Sub(childEnded).Seconds())
				return nil
			}
			time.Sleep(40 * time.Millisecond)
			continue
		}
		quietSince = time.Time{}
		if feeErr != nil || fee == nil || fee.Sign() <= 0 || !fee.IsUint64() || fee.Uint64() > cfg.MaxWei {
			time.Sleep(100 * time.Millisecond)
			continue
		}
		// Build one ordered batch. Every transaction is signed before any write.
		type cancelSend struct {
			nonce uint64
			tx    *types.Transaction
		}
		batch := make([]cancelSend, 0, len(s.Orders)+len(pending))
		seen := make(map[uint64]bool)
		pendingNonces := make([]uint64, 0, len(pending))
		for n := range pending {
			pendingNonces = append(pendingNonces, n)
		}
		sort.Slice(pendingNonces, func(i, j int) bool { return pendingNonces[i] < pendingNonces[j] })
		for _, n := range pendingNonces {
			if n >= nonce && time.Since(lastPendingSend[n]) >= time.Second {
				batch = append(batch, cancelSend{nonce: n, tx: pending[n]})
				seen[n] = true
			}
		}
		nextNonce := nonce
		for _, order := range s.Orders {
			if cancels >= 24 {
				break
			}
			if n, ok := pendingClient[order.Cloid]; ok && pending[n] != nil && n >= nonce {
				continue
			}
			for pending[nextNonce] != nil {
				nextNonce++
			}
			e := cancelPilot(order)
			e.Chain, e.To, e.Account, e.Nonce = 125, c.Perps, p.owner.Hex(), nextNonce
			e.Request.Gas, e.Request.PriceWei = min(120000, cfg.MaxGas), fee.String()
			data, wireErr := e.wire()
			if wireErr != nil {
				return wireErr
			}
			e.Digest = hash(data)
			tx, signErr := p.signAt(e, nextNonce)
			if signErr != nil {
				return signErr
			}
			pending[nextNonce], pendingClient[order.Cloid] = tx, nextNonce
			if !seen[nextNonce] {
				batch = append(batch, cancelSend{nonce: nextNonce, tx: tx})
				seen[nextNonce] = true
			}
			cancels++
			nextNonce++
		}
		var sends sync.WaitGroup
		for i, item := range batch {
			i, item := i, item
			sends.Add(1)
			go func() {
				defer sends.Done()
				timer := time.NewTimer(time.Duration(i) * 20 * time.Millisecond)
				select {
				case <-timer.C:
				case <-ctx.Done():
					return
				}
				_, _ = p.sendCancel(ctx, item.tx, 1500*time.Millisecond)
			}()
		}
		sends.Wait()
		for _, item := range batch {
			lastPendingSend[item.nonce] = time.Now()
		}
		if cancels >= 24 {
			allUsed := true
			for n := range pending {
				if n >= nonce {
					allUsed = false
					break
				}
			}
			if allUsed && nonce >= nextNonce {
				return fmt.Errorf("keeper gave up orders=%d", len(s.Orders))
			}
		}
		time.Sleep(40 * time.Millisecond)
	}
}

// keeperRead runs a read against the primary and uses the secondary only when
// the primary stays silent. The pinned head check prevents stale fallback data.
func keeperRead[T any](ctx context.Context, p *pilot, read func(context.Context, *ethclient.Client) (T, error)) (T, error) {
	var zero T
	if p.keeperReadMu == nil {
		p.keeperReadMu = new(sync.Mutex)
	}
	p.keeperReadMu.Lock()
	first, second := p.rpc, p.sendRPC
	firstNode := 1
	if p.sendRPC != nil && p.keeperPrefer2 && time.Since(p.keeperReadSwitched) < 60*time.Second {
		first, second = p.sendRPC, p.rpc
		firstNode = 2
	}
	p.keeperReadMu.Unlock()
	attempt := func(client *ethclient.Client) (T, error) {
		// The look may contain several progressing calls. Each individual RPC
		// call still gets a bounded silence interval through the context value.
		callCtx, cancel := context.WithTimeout(ctx, 6*time.Second)
		defer cancel()
		return read(callCtx, client)
	}
	v, err := attempt(first)
	if err == nil {
		return v, nil
	}
	if p.sendRPC == nil {
		return zero, err
	}
	if keeperSilent(err) {
		p.keeperReadMu.Lock()
		p.keeperPrefer2 = firstNode == 1
		p.keeperReadSwitched = time.Now()
		p.keeperReadMu.Unlock()
	}
	if second == nil {
		return zero, err
	}
	return attempt(second)
}

func keeperSilent(err error) bool {
	if errors.Is(err, context.DeadlineExceeded) || errors.Is(err, context.Canceled) {
		return true
	}
	var netErr interface{ Timeout() bool }
	return errors.As(err, &netErr) && netErr.Timeout()
}

func keeperSnapshot(ctx context.Context, p *pilot) (bookState, error) {
	s, err := keeperRead(ctx, p, func(readCtx context.Context, client *ethclient.Client) (bookState, error) {
		p.keeperReadMu.Lock()
		defer p.keeperReadMu.Unlock()
		old := p.rpc
		p.rpc = client
		defer func() { p.rpc = old }()
		return p.snapshot(readCtx)
	})
	if err == nil && p.keeperHaveHead && s.Head.Number < p.keeperHead.Number {
		return bookState{}, errors.New("stale keeper read")
	}
	if err == nil {
		p.keeperHead, p.keeperHaveHead = s.Head, true
	}
	return s, err
}

func keeperNonce(ctx context.Context, p *pilot, height uint64) (uint64, error) {
	return keeperRead(ctx, p, func(readCtx context.Context, client *ethclient.Client) (uint64, error) {
		return client.NonceAt(readCtx, p.owner, new(big.Int).SetUint64(height))
	})
}

func keeperFee(ctx context.Context, p *pilot) (*big.Int, error) {
	return keeperRead(ctx, p, func(readCtx context.Context, client *ethclient.Client) (*big.Int, error) {
		return client.SuggestGasPrice(readCtx)
	})
}
