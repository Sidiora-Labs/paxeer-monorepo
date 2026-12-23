package sender

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"os"
	"path/filepath"

	"strings"
	"syscall"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/ethclient"
)

var errCross = errors.New("post-only would cross")

type pilotAttempt struct {
	Intent          Envelope
	Epoch, Estimate uint64
	Hash, BlockHash common.Hash
	Block, Used     uint64
	EffectiveWei    *big.Int
	Reverted        bool
}
type pilotJournal struct {
	Restarts                []int64
	Resting                 []c.GetOrderDetailsResultDetails
	Owner                   common.Address
	Epoch, Next, Generation uint64
	Open, Peak, GasUSD      *big.Int
	Started                 int64
	Owned                   map[string]bool
	Attempts                []pilotAttempt
	ExpiredUncommitted      []pilotAttempt
	Halt                    string
	StopID                  string
	Wave                    []pilotStep
	AskFirst                bool
	Pulling                 bool
}
type pilot struct {
	priceUntil time.Time
	rereadUsed bool
	timing     *pilotTiming
	cfg        PilotConfig
	dir        *os.File
	rpc        *ethclient.Client
	key        *ecdsa.PrivateKey
	owner      common.Address
	state      pilotJournal
	last       bookState
	haveLast   bool
	staleAges  stalePriceAges
	haveStale  bool
	afterSend  func()
	saveHook   func()
	broadcasts int

	repins          int
	stepWrites      int
	stepWriteTotal  time.Duration
	stepWriteMax    time.Duration
	stepPinAgeMS    int64
	stepFrame       time.Duration
	stepChecks      time.Duration
	stepProbe       time.Duration
	stepSign        time.Duration
	stepSend        time.Duration
	stepSettle      time.Duration
	stepLastSend    time.Time
	stepWriteAtSend time.Duration
	stepSends       int
}

func (p *pilot) addPhase(which *time.Duration, started time.Time) {
	*which += time.Since(started)
}

func privateFile(path string) (*os.File, error) {
	f, err := os.OpenFile(path, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil, err
	}
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() || (st.Mode().Perm() != 0400 && st.Mode().Perm() != 0600) || st.Size() > 256 {
		f.Close()
		return nil, errors.New("expected small private regular file")
	}
	return f, nil
}

func pilotKey(f *os.File) (*ecdsa.PrivateKey, error) {
	raw, err := io.ReadAll(io.LimitReader(f, 257))
	defer clear(raw)
	if err != nil {
		return nil, err
	}
	data := bytes.TrimPrefix(bytes.TrimSpace(raw), []byte("0x"))
	var buf [32]byte
	defer clear(buf[:])
	if len(data) == 64 {
		if _, err := hex.Decode(buf[:], data); err == nil {
			return crypto.ToECDSA(buf[:])
		}
	}
	return nil, errors.New("invalid pilot key")
}

func (p *pilot) save() error {
	started := time.Now()
	defer func() { p.recordJournalWrite(time.Since(started)) }()
	if p.saveHook != nil {
		p.saveHook()
	}
	name := filepath.Join(p.dir.Name(), "journal.json")
	f, err := os.CreateTemp(p.dir.Name(), ".next-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	err = json.NewEncoder(f).Encode(p.state)
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err = os.Rename(f.Name(), name); err != nil {
		return err
	}
	return p.dir.Sync()
}

func (p *pilot) recordJournalWrite(d time.Duration) {
	p.stepWrites++
	p.stepWriteTotal += d
	if d > p.stepWriteMax {
		p.stepWriteMax = d
	}
}

func (p *pilot) nonce(ctx context.Context) error {
	latest, err := retryRead(ctx, func() (uint64, error) { return p.rpc.NonceAt(ctx, p.owner, nil) })
	if err != nil {
		return err
	}
	if latest != p.state.Next {
		if p.state.Open != nil {
			p.stop("nonce mismatch")
			if err := p.save(); err != nil {
				return err
			}
		}
		return fmt.Errorf("committed nonce %d, journal %d", latest, p.state.Next)
	}
	return nil
}

func (p *pilot) signAt(e Envelope, nonce uint64) (*types.Transaction, error) {
	started := time.Now()
	defer func() { p.addPhase(&p.stepSign, started) }()
	data, err := e.wire()
	price, ok := amount(e.Request.PriceWei)
	if err != nil || !ok || e.Digest != hash(data) || e.Account != p.owner.Hex() || e.Nonce != nonce || e.Request.Market != 0 || (e.Request.Method != Place && e.Request.Method != CancelClient) || e.Request.Gas > p.cfg.MaxGas || price.Cmp(new(big.Int).SetUint64(p.cfg.MaxWei)) > 0 {
		return nil, ErrInvalid
	}
	tx := types.NewTransaction(e.Nonce, common.HexToAddress(c.Perps), new(big.Int), e.Request.Gas, price, data)
	return types.SignTx(tx, types.LatestSignerForChainID(big.NewInt(125)), p.key)
}

func (p *pilot) send(ctx context.Context, s bookState, e Envelope) error {
	e.Account = p.owner.Hex()
	e.Chain = 125
	e.To = c.Perps
	e.Nonce = p.state.Next
	checksStarted := time.Now()
	price, err := retryRead(ctx, func() (*big.Int, error) { return p.rpc.SuggestGasPrice(ctx) })
	if err != nil {
		p.addPhase(&p.stepChecks, checksStarted)
		return err
	}
	p.addPhase(&p.stepChecks, checksStarted)
	if price.Sign() <= 0 || !price.IsUint64() || price.Uint64() > p.cfg.MaxWei {
		return errors.New("fee cap")
	}
	e.Request.PriceWei = price.String()
	e.Request.Gas = p.cfg.MaxGas
	data, err := e.wire()
	if err != nil {
		return err
	}
	e.Digest = hash(data)
	dst := common.HexToAddress(c.Perps)
	probeStarted := time.Now()
	estimate, err := retryRead(ctx, func() (uint64, error) {
		return p.rpc.EstimateGasAtBlock(ctx, ethereum.CallMsg{From: p.owner, To: &dst, GasPrice: price, Data: data}, new(big.Int).SetUint64(uint64(s.Head.Number)))
	})
	if err != nil {
		p.addPhase(&p.stepProbe, probeStarted)
		if e.Request.Method == Place && postOnlyCross(err) {
			return errCross
		}
		return fmt.Errorf("estimate %s: %w", e.Request.Method, err)
	}
	p.addPhase(&p.stepProbe, probeStarted)
	if estimate < 21000 || estimate > p.cfg.MaxGas || estimate+estimate/5 > p.cfg.MaxGas {
		return errors.New("gas cap")
	}
	e.Request.Gas = estimate + estimate/5
	if e.Request.Method == Place {
		checksStarted = time.Now()
		balance, err := retryRead(ctx, func() (*big.Int, error) { return p.rpc.BalanceAt(ctx, p.owner, nil) })
		p.addPhase(&p.stepChecks, checksStarted)
		if err != nil {
			return err
		}
		reserve := new(big.Int).Mul(new(big.Int).SetUint64(p.cfg.MaxWei), new(big.Int).SetUint64(p.cfg.MaxGas*uint64(4*p.cfg.Levels+5)))
		if balance.Cmp(reserve) < 0 {
			return errors.New("gas reserve")
		}
		if !s.fresh(p.cfg) {
			return errors.New("stale before signing")
		}
	}
	if err = p.nonce(ctx); err != nil {
		return err
	}
	if e.Request.Method == Place && (!s.fresh(p.cfg) || p.stopped() || ctx.Err() != nil) {
		return ErrApproval
	}
	p.state.Attempts = append(p.state.Attempts, pilotAttempt{Intent: e, Epoch: p.state.Epoch, Estimate: estimate})
	if err = p.save(); err != nil {
		return err
	}
	if e.Request.Method == Place {
		p.recordPinAge(s)
	}
	return p.broadcast(ctx)
}

func (p *pilot) broadcast(ctx context.Context) error {
	a := &p.state.Attempts[len(p.state.Attempts)-1]
	tx, err := p.signAt(a.Intent, p.state.Next)
	if err != nil {
		return err
	}
	if a.Hash != (common.Hash{}) && tx.Hash() != a.Hash {
		return errors.New("reconstruction mismatch")
	}
	a.Hash = tx.Hash()
	if err = p.save(); err != nil {
		return err
	}
	if p.broadcasts >= p.cfg.MaxTransactions {
		return ErrBudget
	}
	p.broadcasts++
	sendStarted := time.Now()
	err = p.rpc.SendTransaction(ctx, tx)
	p.addPhase(&p.stepSend, sendStarted)
	p.stepLastSend = time.Now()
	p.stepWriteAtSend = p.stepWriteTotal
	p.stepSends++
	if err == nil && p.afterSend != nil {
		p.afterSend()
	}
	if err == nil {
		p.repins = 0
	}
	if err != nil {
		return fmt.Errorf("ambiguous broadcast %s: %w", a.Hash, err)
	}
	return p.confirm(ctx)
}

func (p *pilot) confirm(ctx context.Context) error {
	a := &p.state.Attempts[len(p.state.Attempts)-1]
	for {
		r, err := retryRead(ctx, func() (*types.Receipt, error) { return p.rpc.TransactionReceipt(ctx, a.Hash) })
		if err == nil {
			if r.TxHash != a.Hash || r.BlockNumber == nil || r.BlockNumber.Sign() == 0 || r.EffectiveGasPrice == nil {
				return errors.New("incomplete receipt")
			}
			h, err := headAt(ctx, p.rpc, hexutil.EncodeBig(r.BlockNumber))
			if err != nil {
				return err
			}
			if h.Hash != r.BlockHash {
				return errors.New("noncanonical receipt")
			}
			a.Block = r.BlockNumber.Uint64()
			a.BlockHash = r.BlockHash
			a.Used = r.GasUsed
			a.EffectiveWei = r.EffectiveGasPrice
			a.Reverted = r.Status != 1
			cost := new(big.Int).Mul(r.EffectiveGasPrice, new(big.Int).SetUint64(r.GasUsed))
			p.state.GasUSD.Add(p.state.GasUSD, cost.Mul(cost, big.NewInt(p.cfg.GasTokenUSD)))
			p.state.Next++
			if a.Reverted {
				p.stop("revert")
			}
			return p.save()
		}
		if !errors.Is(err, ethereum.NotFound) {
			return err
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(40 * time.Millisecond):
		}
	}
}

func (p *pilot) recover(ctx context.Context) error {
	history := p.state.Attempts
	if len(history) == 0 {
		return p.nonce(ctx)
	}
	a := history[len(history)-1]
	if p.state.Pulling && a.Block == 0 && a.Hash != (common.Hash{}) {
		start := len(history) - 1
		for start > 0 && history[start-1].Block == 0 {
			start--
		}
		if a.Intent.Request.Method == Place {
			if err := p.retireExpired(ctx, start); err != nil {
				return err
			}
			if len(p.state.Attempts) == start {
				return p.nonce(ctx)
			}
		}
		return p.finishWindow(ctx, p.state.Attempts[start:], false)
	}
	if a.Block != 0 {
		h, err := headAt(ctx, p.rpc, hexutil.EncodeUint64(a.Block))
		if err != nil {
			return err
		}
		if h.Hash != a.BlockHash || a.Intent.Nonce+1 != p.state.Next {
			return errors.New("journal diverged")
		}
		if p.state.Pulling && len(p.state.Resting) > 0 {
			return p.cancelWindow(ctx, p.state.Resting)
		}
		return p.nonce(ctx)
	}
	if a.Hash != (common.Hash{}) {
		// Sequencer admission can advance pending before hash lookup is visible.
		// Wait for this exact receipt before considering identical rebroadcast.
		wait, cancel := context.WithTimeout(ctx, 3*time.Second)
		err := p.confirm(wait)
		cancel()
		if !errors.Is(err, context.DeadlineExceeded) {
			return err
		}
		_, err = retryRead(ctx, func() (*types.Receipt, error) { return p.rpc.TransactionReceipt(ctx, a.Hash) })
		if err == nil {
			return p.confirm(ctx)
		}
		if !errors.Is(err, ethereum.NotFound) {
			return err
		}
		_, err = p.lookupHash(ctx, a.Hash)
		if err == nil {
			return p.confirm(ctx)
		}
		if !errors.Is(err, ethereum.NotFound) {
			return err
		}
	}
	if err := p.nonce(ctx); err != nil {
		return err
	}
	s, err := p.snapshot(ctx)
	if err != nil {
		return err
	}
	if a.Intent.Request.Method == Place {
		if _, trip, err := p.observe(s); err != nil {
			return err
		} else if trip != "" {
			p.stop(trip)
			if err := p.save(); err != nil {
				return err
			}
			return ErrStopped
		}
		if err = p.approve(s, a.Intent.Request); err != nil {
			return fmt.Errorf("held placement: %w", err)
		}
	} else if o := s.lookup(a.Intent.Client); o == nil || o.OrderId.String() != a.Intent.OrderID {
		return errors.New("cancel target changed")
	}
	return p.broadcast(ctx)
}

func postOnlyCross(err error) bool {
	data, ok := ethclient.RevertErrorData(err)
	return ok && len(data) >= 4 && hexutil.Encode(data[:4]) == "0x096e07cd" || strings.Contains(err.Error(), "LXP_PERPS_POST_ONLY_WOULD_CROSS")
}

// A timed-out RPC can leave a durable placement that never entered the
// sequencer. Only a canonical block beyond every deadline makes it safe to
// retire an absent suffix. Its hashes remain in the journal for review.
func (p *pilot) retireExpired(ctx context.Context, start int) error {
	h, err := headAt(ctx, p.rpc, "latest")
	if err != nil {
		return err
	}
	n := new(big.Int).SetUint64(uint64(h.Number))
	next, err := retryRead(ctx, func() (uint64, error) { return p.rpc.NonceAt(ctx, p.owner, n) })
	if err != nil {
		return err
	}
	w := p.state.Attempts[start:]
	if next < p.state.Next || next-p.state.Next > uint64(len(w)) {
		return ErrInvalid
	}
	cut := start + int(next-p.state.Next)
	if cut == len(p.state.Attempts) {
		return nil
	}
	suffix := p.state.Attempts[cut:]
	for i, a := range suffix {
		if a.Intent.Request.Method != Place || a.Intent.Nonce != next+uint64(i) || a.Intent.Request.Deadline == 0 {
			return ErrInvalid
		}
		if a.Intent.Request.Deadline >= uint64(h.Timestamp) {
			return nil
		}
		if _, err = p.lookupHash(ctx, a.Hash); !errors.Is(err, ethereum.NotFound) {
			return errors.New("expired submission still unresolved")
		}
	}
	check, err := headAt(ctx, p.rpc, hexutil.EncodeBig(n))
	if err != nil || check != h {
		return errors.New("expired window head changed")
	}
	p.stop("expired uncommitted placement")
	p.state.ExpiredUncommitted = append(p.state.ExpiredUncommitted, suffix...)
	p.state.Attempts = p.state.Attempts[:cut]
	fmt.Printf("expired uncommitted first_nonce=%d count=%d height=%d\n", next, len(suffix), h.Number)
	return p.save()
}

func (p *pilot) lookupHash(ctx context.Context, h common.Hash) (*types.Transaction, error) {
	return retryRead(ctx, func() (*types.Transaction, error) {
		tx, _, err := p.rpc.TransactionByHash(ctx, h)
		return tx, err
	})
}
