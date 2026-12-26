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
	"sync"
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
	Withdrawn               []pilotAttempt
	ExpiredUncommitted      []pilotAttempt
	Halt                    string
	StopID                  string
	Wave                    []pilotStep
	AskFirst                bool
	Pulling                 bool
	Unknown                 []uint64 `json:",omitempty"`
}
type pilot struct {
	priceUntil   time.Time
	rereadUsed   bool
	timing       *pilotTiming
	cfg          PilotConfig
	dir          *os.File
	rpc          *ethclient.Client
	sendRPC      *ethclient.Client
	sendMu       *sync.Mutex
	preferSend2  bool
	sendSwitched time.Time
	key          *ecdsa.PrivateKey
	owner        common.Address
	state        pilotJournal
	last         bookState
	haveLast     bool
	staleAges    stalePriceAges
	haveStale    bool
	afterSend    func()
	saveHook     func()
	broadcasts   int

	repins              int
	stepWrites          int
	stepWriteTotal      time.Duration
	stepWriteMax        time.Duration
	stepPinAgeMS        int64
	stepFrame           time.Duration
	stepChecks          time.Duration
	stepProbe           time.Duration
	stepSign            time.Duration
	stepSend            time.Duration
	stepSettle          time.Duration
	stepLastSend        time.Time
	stepWriteAtSend     time.Duration
	stepSends           int
	processStarted      time.Time
	loadedHalt          bool
	normalTickBegun     bool
	unknownPlacements   int
	unknownWaited       time.Duration
	writer              *pilotJournalWriter
	journalLock         *sync.Mutex
	lastJournalSeq      uint64
	placementBlockedSeq uint64
	keeper              bool
	keeperHead          pilotHead
	keeperHaveHead      bool
	keeperPrefer2       bool
	keeperReadSwitched  time.Time
	keeperReadMu        *sync.Mutex
}

type journalSnapshot struct {
	seq    uint64
	data   []byte
	handed time.Time
}

type journalHandover struct {
	seq    uint64
	handed time.Time
}

type pilotJournalWriter struct {
	mu          sync.Mutex
	dir         *os.File
	pending     *journalSnapshot
	seq         uint64
	renamed     uint64
	durable     uint64
	handovers   []journalHandover
	hold        bool
	err         error
	dropped     uint64
	lastLog     time.Time
	wake        chan struct{}
	done        chan struct{}
	stop        chan struct{}
	journalLock *sync.Mutex
	workers     sync.WaitGroup
	stopped     bool
}

var pilotJournalSync = func(f *os.File) error { return f.Sync() }
var pilotJournalRename = os.Rename
var pilotJournalDirSync = func(f *os.File) error { return f.Sync() }
var pilotJournalBackgroundAge = 10 * time.Second

func newPilotJournalWriter(dir *os.File, journalLock *sync.Mutex) *pilotJournalWriter {
	if journalLock == nil {
		journalLock = new(sync.Mutex)
	}
	w := &pilotJournalWriter{dir: dir, journalLock: journalLock, wake: make(chan struct{}, 1), done: make(chan struct{}), stop: make(chan struct{})}
	go w.loop()
	return w
}

func (w *pilotJournalWriter) loop() {
	defer close(w.done)
	for {
		w.mu.Lock()
		if w.pending != nil && !w.hold {
			oldest := w.pending.handed
			if len(w.handovers) != 0 {
				oldest = w.handovers[0].handed
			}
			wait := time.Until(oldest.Add(pilotJournalBackgroundAge))
			pending := w.pending
			if wait <= 0 {
				w.pending = nil
				w.mu.Unlock()
				w.mu.Lock()
				overtaken := pending.seq <= w.durable
				w.mu.Unlock()
				if !overtaken {
					if err := w.writeBytes(pending.data, pending.seq, "background", pending.handed); err != nil {
						w.setError(err)
					}
				}
				continue
			}
			w.mu.Unlock()
			t := time.NewTimer(wait)
			select {
			case <-t.C:
			case <-w.wake:
				if !t.Stop() {
					select {
					case <-t.C:
					default:
					}
				}
			case <-w.stop:
				if !t.Stop() {
					select {
					case <-t.C:
					default:
					}
				}
				w.flushPending()
				return
			}
			continue
		}
		w.mu.Unlock()
		select {
		case <-w.wake:
		case <-w.stop:
			w.flushPending()
			return
		}
	}
}

func (w *pilotJournalWriter) beginStep() {
	w.mu.Lock()
	w.hold = true
	w.mu.Unlock()
}

func (w *pilotJournalWriter) endStep() {
	w.mu.Lock()
	w.hold = false
	w.mu.Unlock()
	select {
	case w.wake <- struct{}{}:
	default:
	}
}

func (w *pilotJournalWriter) enqueueBytes(data []byte) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.seq++
	now := time.Now()
	if w.pending != nil {
		w.dropped++
	}
	w.pending = &journalSnapshot{seq: w.seq, data: append([]byte(nil), data...), handed: now}
	w.handovers = append(w.handovers, journalHandover{seq: w.seq, handed: now})
	select {
	case w.wake <- struct{}{}:
	default:
	}
	return nil
}

func (w *pilotJournalWriter) stale() bool {
	w.mu.Lock()
	oldest := time.Time{}
	if len(w.handovers) != 0 {
		oldest = w.handovers[0].handed
	}
	w.mu.Unlock()
	return !oldest.IsZero() && time.Since(oldest) >= 30*time.Second
}

func (w *pilotJournalWriter) error() error {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.takeErrorLocked()
}

func (w *pilotJournalWriter) takeErrorLocked() error {
	err := w.err
	w.err = nil
	return err
}

func (w *pilotJournalWriter) setError(err error) {
	w.mu.Lock()
	if w.err == nil {
		w.err = err
	}
	w.mu.Unlock()
}

func (w *pilotJournalWriter) intentBytes(data []byte) error {
	w.mu.Lock()
	w.seq++
	seq := w.seq
	now := time.Now()
	w.handovers = append(w.handovers, journalHandover{seq: seq, handed: now})
	w.mu.Unlock()
	return w.writeBytes(data, seq, "intent", now)
}

// enqueueIntent hands a state snapshot to an immediate writer and returns
// without waiting for the disk. Sequence ordering prevents an older write
// that finishes late from replacing a newer snapshot.
func (w *pilotJournalWriter) enqueueIntent(data []byte) (uint64, error) {
	w.mu.Lock()
	if w.stopped {
		w.mu.Unlock()
		return 0, ErrStopped
	}
	w.seq++
	seq := w.seq
	now := time.Now()
	w.handovers = append(w.handovers, journalHandover{seq: seq, handed: now})
	w.workers.Add(1)
	w.mu.Unlock()
	go func() {
		defer w.workers.Done()
		if err := w.writeBytes(data, seq, "intent", now); err != nil {
			w.setError(err)
		}
	}()
	return seq, nil
}

func (w *pilotJournalWriter) waitDurable(ctx context.Context, seq uint64, valid ...func() bool) error {
	for {
		if len(valid) != 0 && !valid[0]() {
			return ErrApproval
		}
		w.mu.Lock()
		err := w.takeErrorLocked()
		durable := w.durable
		w.mu.Unlock()
		if err != nil {
			return err
		}
		if durable >= seq {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(10 * time.Millisecond):
		}
	}
}

func (w *pilotJournalWriter) flushPending() {
	for {
		w.mu.Lock()
		p := w.pending
		w.pending = nil
		w.mu.Unlock()
		if p == nil {
			return
		}
		w.mu.Lock()
		overtaken := p.seq <= w.durable
		w.mu.Unlock()
		if overtaken {
			continue
		}
		if err := w.writeBytes(p.data, p.seq, "background", p.handed); err != nil {
			w.setError(err)
		}
	}
}

func (w *pilotJournalWriter) stopAndFlush() error {
	w.mu.Lock()
	w.stopped = true
	w.mu.Unlock()
	close(w.stop)
	<-w.done
	w.workers.Wait()
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.err
}

func (w *pilotJournalWriter) writeBytes(data []byte, seq uint64, kind string, handed time.Time) error {
	started := time.Now()
	f, err := os.CreateTemp(w.dir.Name(), ".next-")
	if err != nil {
		return err
	}
	name := f.Name()
	defer os.Remove(name)
	_, err = f.Write(append(data, '\n'))
	if err == nil {
		err = pilotJournalSync(f)
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	w.journalLock.Lock()
	w.mu.Lock()
	if seq <= w.renamed {
		renamed := w.renamed
		w.mu.Unlock()
		w.journalLock.Unlock()
		err = pilotJournalDirSync(w.dir)
		if err == nil {
			w.markDurable(renamed)
		}
		w.logWrite(data, kind, handed, started, err)
		return err
	}
	w.mu.Unlock()
	err = pilotJournalRename(name, filepath.Join(w.dir.Name(), "journal.json"))
	if err == nil {
		w.mu.Lock()
		if seq > w.renamed {
			w.renamed = seq
		}
		w.mu.Unlock()
	}
	w.journalLock.Unlock()
	if err == nil {
		err = pilotJournalDirSync(w.dir)
	}
	if err == nil {
		w.markDurable(seq)
	}
	w.logWrite(data, kind, handed, started, err)
	return err
}

func (w *pilotJournalWriter) markDurable(seq uint64) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if seq > w.durable {
		w.durable = seq
	}
	cut := 0
	for cut < len(w.handovers) && w.handovers[cut].seq <= w.durable {
		cut++
	}
	if cut != 0 {
		w.handovers = append([]journalHandover(nil), w.handovers[cut:]...)
	}
}

func (w *pilotJournalWriter) logWrite(data []byte, kind string, handed, started time.Time, err error) {
	if err != nil {
		return
	}
	d := time.Since(started)
	w.mu.Lock()
	defer w.mu.Unlock()
	if d >= time.Second || time.Since(w.lastLog) >= 60*time.Second {
		fmt.Printf("journal bytes=%d write_ms=%d kind=%s unsaved_ms=%d dropped=%d\n", len(data), d.Milliseconds(), kind, time.Since(handed).Milliseconds(), w.dropped)
		w.lastLog = time.Now()
		w.dropped = 0
	}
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
	if p.writer != nil {
		return p.writer.intentBytes(encode(p.state))
	}
	lock := p.journalLock
	if lock == nil {
		lock = new(sync.Mutex)
	}
	lock.Lock()
	defer lock.Unlock()
	name := filepath.Join(p.dir.Name(), "journal.json")
	f, err := os.CreateTemp(p.dir.Name(), ".next-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	err = json.NewEncoder(f).Encode(p.state)
	if err == nil {
		err = pilotJournalSync(f)
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err = pilotJournalRename(f.Name(), name); err != nil {
		return err
	}
	return pilotJournalDirSync(p.dir)
}

// saveIntent records a cancellation or halt without putting the caller on the
// journal's sync path. Placements use savePlacement instead and wait below.
func (p *pilot) saveIntent() error {
	if p.writer == nil {
		return p.save()
	}
	seq, err := p.writer.enqueueIntent(encode(p.state))
	if err == nil {
		p.lastJournalSeq = seq
	}
	return err
}

func (p *pilot) savePlacement(ctx context.Context) error {
	if p.writer == nil {
		return p.save()
	}
	seq, err := p.writer.enqueueIntent(encode(p.state))
	if err != nil {
		return err
	}
	p.lastJournalSeq = seq
	started := time.Now()
	err = p.writer.waitDurable(ctx, seq, func() bool {
		return !p.stopped() && (!p.haveLast || p.last.fresh(p.cfg))
	})
	p.recordJournalWrite(time.Since(started))
	return err
}

// saveBackground hands an immutable copy to the single journal writer. Intent
// saves continue through save and therefore remain on the send path.
func (p *pilot) saveBackground() error {
	if p.writer == nil {
		return p.save()
	}
	if err := p.writer.error(); err != nil {
		return err
	}
	if p.writer.stale() {
		return p.save()
	}
	if p.saveHook != nil {
		p.saveHook()
	}
	if err := p.writer.enqueueBytes(encode(p.state)); err != nil {
		return err
	}
	return nil
}

func (p *pilot) stopWriter() error {
	if p.writer == nil {
		return nil
	}
	err := p.writer.stopAndFlush()
	p.writer = nil
	return err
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
			if err := p.saveIntent(); err != nil {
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
	if e.Request.Method == Place && !p.placementAvailable() {
		return nil
	}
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
	if e.Request.Method == Place {
		tx, signErr := p.signAt(e, p.state.Next)
		if signErr != nil {
			delete(p.state.Owned, e.Client.String())
			p.state.Attempts = p.state.Attempts[:len(p.state.Attempts)-1]
			_ = p.saveIntent()
			return signErr
		}
		p.state.Attempts[len(p.state.Attempts)-1].Hash = tx.Hash()
	}
	if e.Request.Method == Place {
		err = p.savePlacement(ctx)
	} else {
		err = p.saveIntent()
	}
	if err != nil {
		if e.Request.Method == Place {
			delete(p.state.Owned, e.Client.String())
			p.state.Attempts = p.state.Attempts[:len(p.state.Attempts)-1]
			_ = p.saveIntent()
			if errors.Is(err, ErrApproval) || errors.Is(err, context.DeadlineExceeded) {
				p.placementBlockedSeq = p.lastJournalSeq
				return nil
			}
		}
		return err
	}
	if e.Request.Method == Place {
		p.recordPinAge(s)
	}
	if e.Request.Method == Place {
		return p.broadcast(ctx, func() bool {
			return p.fits(ctx, s, 0, 1) && !p.stopped() && s.fresh(p.cfg) && uint64(time.Now().Unix()) < e.Request.Deadline
		})
	}
	return p.broadcast(ctx)
}

func (p *pilot) placementAvailable() bool {
	if p.placementBlockedSeq == 0 || p.writer == nil {
		return true
	}
	p.writer.mu.Lock()
	durable := p.writer.durable
	p.writer.mu.Unlock()
	if durable < p.placementBlockedSeq {
		fmt.Println("placement waits for journal")
		return false
	}
	p.placementBlockedSeq = 0
	return true
}

func (p *pilot) broadcast(ctx context.Context, placementOK ...func() bool) error {
	a := &p.state.Attempts[len(p.state.Attempts)-1]
	tx, err := p.signAt(a.Intent, p.state.Next)
	if err != nil {
		return err
	}
	if a.Hash != (common.Hash{}) && tx.Hash() != a.Hash {
		return errors.New("reconstruction mismatch")
	}
	a.Hash = tx.Hash()
	if a.Intent.Request.Method != Place {
		if err = p.saveIntent(); err != nil {
			return err
		}
	}
	if p.broadcasts >= p.cfg.MaxTransactions {
		return ErrBudget
	}
	p.broadcasts++
	sendStarted := time.Now()
	var stillValid func() bool
	if len(placementOK) != 0 {
		stillValid = placementOK[0]
	}
	if a.Intent.Request.Method == Place {
		err = p.submit(ctx, tx, a.Intent.Request.Method, stillValid)
	} else {
		sendCtx, cancel := p.cancelContext(ctx, 1)
		err, _ = p.sendCancel(sendCtx, tx, 1500*time.Millisecond)
		cancel()
	}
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
			return p.saveIntent()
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
	{
		latest, err := retryRead(ctx, func() (uint64, error) { return p.rpc.NonceAt(ctx, p.owner, nil) })
		if err != nil {
			return err
		}
		if latest < p.state.Next {
			deadline, ok := ctx.Deadline()
			for latest < p.state.Next && (!ok || time.Now().Before(deadline)) {
				select {
				case <-ctx.Done():
					return ctx.Err()
				case <-time.After(100 * time.Millisecond):
				}
				latest, err = retryRead(ctx, func() (uint64, error) { return p.rpc.NonceAt(ctx, p.owner, nil) })
				if err != nil {
					return err
				}
			}
			if latest < p.state.Next {
				if err := ctx.Err(); err != nil {
					return err
				}
				return context.DeadlineExceeded
			}
		}
		tailStart := len(p.state.Attempts)
		for tailStart > 0 && p.state.Attempts[tailStart-1].Block == 0 {
			tailStart--
		}
		unsettled := p.state.Attempts[tailStart:]
		knownThrough := p.state.Next + uint64(len(unsettled))
		if latest > knownThrough {
			settled := append([]pilotAttempt(nil), p.state.Attempts[:tailStart]...)
			withdrawn := append([]pilotAttempt(nil), p.state.Withdrawn...)
			gas := new(big.Int).Set(p.state.GasUSD)
			expired := append([]pilotAttempt(nil), p.state.ExpiredUncommitted...)
			unknown := append([]uint64(nil), p.state.Unknown...)
			for _, a := range unsettled {
				if a.Intent.Nonce >= latest {
					continue
				}
				r, receiptErr := retryRead(ctx, func() (*types.Receipt, error) {
					return p.rpc.TransactionReceipt(ctx, a.Hash)
				})
				if errors.Is(receiptErr, ethereum.NotFound) {
					for _, wa := range withdrawn {
						if wa.Intent.Nonce == a.Intent.Nonce {
							r, receiptErr = retryRead(ctx, func() (*types.Receipt, error) { return p.rpc.TransactionReceipt(ctx, wa.Hash) })
							if receiptErr == nil {
								a = wa
							}
							break
						}
					}
				}
				if receiptErr != nil && !errors.Is(receiptErr, ethereum.NotFound) {
					return receiptErr
				}
				if receiptErr == nil && r != nil && r.BlockNumber != nil && r.EffectiveGasPrice != nil {
					a.Block = r.BlockNumber.Uint64()
					a.BlockHash = r.BlockHash
					a.Used = r.GasUsed
					a.EffectiveWei = r.EffectiveGasPrice
					a.Reverted = r.Status != 1
					cost := new(big.Int).Mul(r.EffectiveGasPrice, new(big.Int).SetUint64(r.GasUsed))
					gas.Add(gas, cost.Mul(cost, big.NewInt(p.cfg.GasTokenUSD)))
					settled = append(settled, a)
					continue
				}
				expired = append(expired, a)
				unknown = append(unknown, a.Intent.Nonce)
			}
			for _, wa := range withdrawn {
				won := false
				for _, done := range settled {
					if done.Intent.Nonce == wa.Intent.Nonce && done.Hash == wa.Hash {
						won = true
						break
					}
				}
				if !won {
					expired = append(expired, wa)
				}
			}
			for n := p.state.Next + uint64(len(unsettled)); n < latest; n++ {
				unknown = append(unknown, n)
			}
			seen := make(map[uint64]bool, len(unknown))
			unique := unknown[:0]
			for _, n := range unknown {
				if !seen[n] {
					seen[n] = true
					unique = append(unique, n)
				}
			}
			p.state.GasUSD = gas
			for _, n := range unique {
				p.bookUnknown(n)
			}
			p.state.ExpiredUncommitted = expired
			p.state.Withdrawn = nil
			p.state.Attempts = settled
			p.stop("journal behind chain")
			p.state.Next = latest
			p.state.Resting = nil
			return p.saveIntent()
		}
	}
	// A power cut after the withdrawal intent leaves the replacement cancel
	// window in Attempts and the original placements in Withdrawn. Settlement
	// resolves either transaction for each contested nonce.
	if len(p.state.Withdrawn) != 0 {
		history := p.state.Attempts
		start := len(history)
		for start > 0 && history[start-1].Block == 0 {
			start--
		}
		if start == len(history) {
			return errors.New("withdrawn window missing")
		}
		return p.finishWindow(ctx, history[start:], false)
	}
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
			if done, err := p.waitPlacementWindow(ctx, start); err != nil {
				return err
			} else if done {
				return p.finishWindow(ctx, p.state.Attempts[start:], false)
			}
			return p.withdrawPlacementWindow(ctx, start)
		}
		return p.finishWindow(ctx, p.state.Attempts[start:], false)
	}
	if a.Block != 0 {
		h, err := headAt(ctx, p.rpc, hexutil.EncodeUint64(a.Block))
		if err != nil {
			return err
		}
		if h.Hash != a.BlockHash || (a.Intent.Nonce+1 != p.state.Next && !(p.state.Halt == "journal behind chain" && a.Intent.Nonce+1 < p.state.Next)) {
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
			if err := p.saveIntent(); err != nil {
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

func (p *pilot) placementNonceAt(ctx context.Context, head pilotHead) (uint64, error) {
	return retryRead(ctx, func() (uint64, error) {
		return p.rpc.NonceAt(ctx, p.owner, new(big.Int).SetUint64(uint64(head.Number)))
	})
}

func (p *pilot) waitPlacementWindow(ctx context.Context, start int) (bool, error) {
	w := p.state.Attempts[start:]
	if len(w) == 0 {
		return true, nil
	}
	first, end := w[0].Intent.Nonce, w[0].Intent.Nonce+uint64(len(w))
	deadline := time.Now().Add(1500 * time.Millisecond)
	for {
		n, err := retryRead(ctx, func() (uint64, error) { return p.rpc.NonceAt(ctx, p.owner, nil) })
		if err != nil {
			return false, err
		}
		if n < first || n > end {
			return false, errors.New("nonce outside nonce window")
		}
		if n == end {
			return true, nil
		}
		if time.Now().After(deadline) {
			return false, nil
		}
		select {
		case <-ctx.Done():
			return false, ctx.Err()
		case <-time.After(75 * time.Millisecond):
		}
	}
}

func cloneAttempt(a pilotAttempt) pilotAttempt {
	if a.EffectiveWei != nil {
		a.EffectiveWei = new(big.Int).Set(a.EffectiveWei)
	}
	return a
}

func applyWindowReceipt(a *pilotAttempt, r *types.Receipt, gasUSD *big.Int, gasTokenUSD int64) error {
	if r == nil || r.TxHash != a.Hash || r.BlockNumber == nil || r.BlockNumber.Sign() <= 0 || r.EffectiveGasPrice == nil {
		return errors.New("invalid window receipt")
	}
	a.Block = r.BlockNumber.Uint64()
	a.BlockHash = r.BlockHash
	a.Used = r.GasUsed
	a.EffectiveWei = new(big.Int).Set(r.EffectiveGasPrice)
	a.Reverted = r.Status != 1
	cost := new(big.Int).Mul(r.EffectiveGasPrice, new(big.Int).SetUint64(r.GasUsed))
	gasUSD.Add(gasUSD, cost.Mul(cost, big.NewInt(gasTokenUSD)))
	return nil
}

func (p *pilot) withdrawPlacementWindow(ctx context.Context, start int) error {
	w := p.state.Attempts[start:]
	if len(w) == 0 || w[0].Intent.Request.Method != Place {
		return ErrInvalid
	}
	latest, err := headAt(ctx, p.rpc, "latest")
	if err != nil {
		return err
	}
	committed, err := p.placementNonceAt(ctx, latest)
	if err != nil {
		return err
	}
	first, end := w[0].Intent.Nonce, w[0].Intent.Nonce+uint64(len(w))
	if committed < first || committed > end {
		return errors.New("nonce outside nonce window")
	}
	if committed == end {
		return p.finishWindow(ctx, w, false)
	}
	prefix := int(committed - first)

	// Validate the committed prefix before changing any journal state.
	settled := make([]pilotAttempt, prefix)
	gasUSD := new(big.Int).Set(p.state.GasUSD)
	for i := 0; i < prefix; i++ {
		a := cloneAttempt(w[i])
		r, e := retryRead(ctx, func() (*types.Receipt, error) { return p.rpc.TransactionReceipt(ctx, a.Hash) })
		if e != nil {
			return e
		}
		if r == nil || r.BlockNumber == nil || r.BlockNumber.Sign() <= 0 {
			return errors.New("invalid window receipt")
		}
		h, e := headAt(ctx, p.rpc, hexutil.EncodeBig(r.BlockNumber))
		if e != nil {
			return e
		}
		if h.Hash != r.BlockHash {
			return errors.New("noncanonical receipt")
		}
		if e = applyWindowReceipt(&a, r, gasUSD, p.cfg.GasTokenUSD); e != nil {
			return e
		}
		settled[i] = a
	}

	// Read orders from a head at least as new as the nonce observation.
	s, err := p.snapshot(ctx)
	if err != nil {
		return err
	}
	if uint64(s.Head.Number) < uint64(latest.Number) {
		return errors.New("withdrawal head regressed")
	}
	resting := make(map[string]bool, len(s.Orders))
	targets := append([]c.GetOrderDetailsResultDetails(nil), s.Orders...)
	for _, o := range s.Orders {
		resting[Client(o.Cloid).String()] = true
	}
	missing := int(end - committed)
	size := max(missing, len(targets))
	for _, a := range w[prefix:] {
		if len(targets) == size {
			break
		}
		if !resting[a.Intent.Client.String()] {
			// Never admitted, so it has no order id; only the client id is sent.
			targets = append(targets, c.GetOrderDetailsResultDetails{Cloid: a.Intent.Client, OrderId: big.NewInt(1)})
		}
	}
	if len(targets) < size {
		return errors.New("insufficient cancel ids")
	}
	fee, err := retryRead(ctx, func() (*big.Int, error) { return p.rpc.SuggestGasPrice(ctx) })
	if err != nil {
		return err
	}
	if fee.Sign() <= 0 || !fee.IsUint64() || fee.Uint64() > p.cfg.MaxWei {
		return ErrBudget
	}
	cancels := make([]pilotAttempt, 0, size)
	for i, o := range targets {
		e := cancelPilot(o)
		e.Chain, e.To, e.Account, e.Nonce = 125, c.Perps, p.owner.Hex(), committed+uint64(i)
		e.Request.Gas, e.Request.PriceWei = min(120000, p.cfg.MaxGas), fee.String()
		data, eErr := e.wire()
		if eErr != nil {
			return eErr
		}
		e.Digest = hash(data)
		tx, eErr := p.signAt(e, e.Nonce)
		if eErr != nil {
			return eErr
		}
		cancels = append(cancels, pilotAttempt{Intent: e, Epoch: p.state.Epoch, Hash: tx.Hash()})
	}

	next := p.state
	next.GasUSD = gasUSD
	next.Attempts = append([]pilotAttempt(nil), p.state.Attempts[:start]...)
	next.Attempts = append(next.Attempts, settled...)
	next.Withdrawn = make([]pilotAttempt, len(w)-prefix)
	for i, a := range w[prefix:] {
		next.Withdrawn[i] = cloneAttempt(a)
	}
	next.Attempts = append(next.Attempts, cancels...)
	next.Next = committed
	next.Resting = nil
	tmp := *p
	tmp.state = next
	tmp.stop("withdrawn uncommitted placement")
	next = tmp.state
	oldState := p.state
	p.state = next
	for _, a := range settled {
		if a.Reverted {
			fmt.Printf("revert method=%s nonce=%d hash=%s\n", a.Intent.Request.Method, a.Intent.Nonce, a.Hash)
		}
	}
	fmt.Printf("withdrawn placement first_nonce=%d count=%d\n", w[prefix].Intent.Nonce, len(w)-prefix)
	if err := p.saveIntent(); err != nil {
		p.state = oldState
		return err
	}
	return p.finishWindow(ctx, p.state.Attempts[len(p.state.Attempts)-len(cancels):], true)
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
			if err == nil {
				return nil
			}
			return err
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
	return p.saveIntent()
}

func (p *pilot) lookupHash(ctx context.Context, h common.Hash) (*types.Transaction, error) {
	return retryRead(ctx, func() (*types.Transaction, error) {
		tx, _, err := p.rpc.TransactionByHash(ctx, h)
		return tx, err
	})
}
