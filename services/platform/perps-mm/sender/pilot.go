package sender

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/quote"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/risk"
	gethrpc "github.com/ethereum/go-ethereum/rpc"
	"io"
	"math/big"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/ethereum/go-ethereum/common"

	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/ethclient"
)

// PilotConfig is for a dedicated, newly enrolled BTC account. USD settings
// are whole dollars. Stop fractions use millionths of approved capital.
type PilotConfig struct {
	RPC, SendRPC, KeyFile, Directory, Account         string
	EnrollNonce                                       uint64
	CapitalUSD, LevelUSD, MaxPositionUSD, GasTokenUSD int64
	Levels, FirstBP, StepBP, MaxTransactions, MaxOpen int
	DailyPPM, TotalPPM                                int64
	QuoteSeconds, PriceSeconds, MaxGas, MaxWei        uint64
}

// BTC publishes every 5s. Measured p99 age 7616ms plus 2s rounded up,
// capped at two publication intervals. The head limit stays at 5s.
func PilotDefaults() PilotConfig {
	return PilotConfig{CapitalUSD: 20000, LevelUSD: 1000, MaxPositionUSD: 3000, GasTokenUSD: 1, Levels: 3, FirstBP: 30, StepBP: 15, MaxTransactions: 6, MaxOpen: 3, DailyPPM: 10000, TotalPPM: 20000, QuoteSeconds: 60, PriceSeconds: 10, MaxGas: 600000, MaxWei: 1000000000000}
}

func (cfg PilotConfig) validate() error {
	if !common.IsHexAddress(cfg.Account) || cfg.RPC == "" || cfg.Directory == "" || cfg.KeyFile == "" ||
		cfg.CapitalUSD <= 0 || cfg.LevelUSD < 10 || cfg.LevelUSD > cfg.MaxPositionUSD || cfg.MaxPositionUSD > cfg.CapitalUSD ||
		cfg.GasTokenUSD <= 0 || cfg.Levels < 1 || cfg.Levels > 18 || cfg.FirstBP < 1 || cfg.StepBP < 1 || cfg.FirstBP > 9999 || cfg.StepBP > 9999 || cfg.FirstBP+(cfg.Levels-1)*cfg.StepBP >= 10000 ||
		cfg.MaxOpen < 1 || cfg.MaxOpen > 3 || cfg.MaxTransactions < 1 || cfg.MaxTransactions > 72 || cfg.DailyPPM < 1 || cfg.DailyPPM > 10000 || cfg.TotalPPM < 1 || cfg.TotalPPM > 20000 ||
		cfg.QuoteSeconds < 3 || cfg.QuoteSeconds > 1200 || cfg.PriceSeconds < 1 || cfg.PriceSeconds > 15 || cfg.MaxGas < 21000 || cfg.MaxGas > 2000000 || cfg.MaxWei == 0 {
		return ErrInvalid
	}
	return nil
}

type pilotStep struct {
	Old, New    Client
	Buy         bool
	Level       byte
	Limit, Base string
}

var errStaleApproval = errors.New("stale approval")

func (p *pilot) plan(s bookState) error {
	if len(s.Orders) > 2*p.cfg.Levels {
		return errors.New("pull before reducing depth")
	}
	ask := p.state.AskFirst
	if s.Position.SizeBase != nil {
		ask = s.Position.IsLong
	}
	if len(s.Orders) == 0 {
		p.state.AskFirst = !ask
	}

	for i := 1; i <= p.cfg.Levels; i++ {
		for _, buy := range []bool{!ask, ask} {
			step := pilotStep{Level: byte(i), Buy: buy}
			for _, o := range s.Orders {
				if o.Cloid[9] == byte(i) && o.IsLong == buy {
					if step.Old != (Client{}) {
						return errors.New("unresolved overlap")
					}
					step.Old = o.Cloid
				}
			}
			d := p.cfg.FirstBP + (i-1)*p.cfg.StepBP
			limit, base, err := p.cfg.level(0, buy, d, s.Feed.IndexPrice, s.Mark)
			if err != nil {
				return err
			}
			if p.state.Generation >= maxGeneration {
				return ErrInvalid
			}
			p.state.Generation++
			step.New = client(0, buy, byte(i), p.state.Generation)
			step.Limit = limit.String()
			step.Base = base.String()
			p.state.Wave = append(p.state.Wave, step)
		}
	}
	return p.saveBackground()
}

func (p *pilot) approve(s bookState, r Request, prior ...*Request) error {
	if r.Deadline <= uint64(s.Head.Timestamp)+1 || p.state.Halt != "" || p.state.Pulling {
		return ErrApproval
	}
	price, ok := amount(r.Limit)
	if !ok {
		return ErrInvalid
	}
	if (r.Buy && price.Cmp(s.Feed.IndexPrice) >= 0) || (!r.Buy && price.Cmp(s.Feed.IndexPrice) <= 0) {
		return ErrApproval
	}
	for _, o := range s.Orders {
		if o.IsLong != r.Buy && ((r.Buy && price.Cmp(o.LimitPrice) >= 0) || (!r.Buy && price.Cmp(o.LimitPrice) <= 0)) {
			return ErrApproval
		}
	}
	port, err := p.portfolio(s, append(prior, &r)...)
	if err != nil {
		return err
	}
	if err := risk.PilotAdmission(port, risk.Raw(s.Account.EquityUsd), risk.Units(p.cfg.MaxPositionUSD)); err != nil {
		return err
	}
	if !s.fresh(p.cfg) {
		return fmt.Errorf("%w: %w", errStaleApproval, ErrApproval)
	}
	return nil
}

func (p *pilot) stop(reason string) {
	if p.state.Halt == "" || transient(p.state.Halt) && !transient(reason) {
		p.state.Halt = reason
		p.state.StopID = hash([]byte(fmt.Sprintf("%s/%d/%d/%s", p.owner, p.state.Epoch, p.state.Next, reason)))
	}
	p.state.Wave = nil
	p.state.Pulling = true
	p.repins = 0
}

func (p *pilot) reset() error {
	path := filepath.Join(p.cfg.Directory, "reset")
	f, err := privateFile(path)
	if err != nil {
		return err
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, 257))
	if err != nil {
		return err
	}
	if p.state.StopID == "" || strings.TrimSpace(string(b)) != p.state.StopID {
		return errors.New("reset does not match this incident")
	}
	if err = os.Remove(path); err != nil {
		return err
	}
	incident, reason := p.state.StopID, p.state.Halt
	p.state.Halt = ""
	p.state.StopID = ""
	p.state.Unknown = nil
	if err := p.saveIntent(); err != nil {
		return err
	}
	fmt.Printf("reset accepted incident=%s prior_halt=%q verified_empty=true nonce=%d\n", incident, reason, p.state.Next)
	return nil
}

type PilotReport struct {
	Height, Next                                              uint64
	Orders                                                    int
	Halt, StopID                                              string
	Remaining                                                 int
	Inventory, IM, MM, Equity, Daily, Peak, Inception, GasUSD string
}

func (p *pilot) observe(s bookState) (PilotReport, string, error) {
	a := s.Account
	economic := new(big.Int).Sub(a.EquityUsd, p.state.GasUSD)
	if economic.Cmp(p.state.Peak) > 0 {
		p.state.Peak = economic
	}
	port, err := p.portfolio(s)
	if err != nil {
		return PilotReport{}, "", err
	}
	report := PilotReport{uint64(s.Head.Number), p.state.Next, len(s.Orders), p.state.Halt, p.state.StopID, len(p.state.Wave), port.Markets[0].Q.String(), a.InitialMarginUsd.String(), a.MaintenanceMarginUsd.String(), a.EquityUsd.String(), port.Daily.String(), port.Peak.String(), port.Inception.String(), p.state.GasUSD.String()}
	hit := func(loss *big.Int, ppm int64) bool {
		return loss.Cmp(new(big.Int).Mul(big.NewInt(p.cfg.CapitalUSD), big.NewInt(ppm*1000000000000))) >= 0
	}
	nowMS := uint64(time.Now().UnixMilli())
	switch {
	case hit(port.Peak.Raw(), p.cfg.TotalPPM) || hit(port.Inception.Raw(), p.cfg.TotalPPM):
		return report, "total loss", nil
	case hit(port.Daily.Raw(), p.cfg.DailyPPM):
		return report, "daily loss", nil
	case !s.freshAt(p.cfg, nowMS):
		p.staleAges = s.freshnessAges(p.cfg, nowMS)
		p.haveStale = true
		return report, "stale price", nil
	case time.Now().Unix()-p.state.Started >= 86400:
		return report, "session ended", nil
	}
	return report, "", nil
}

func cancelPilot(o c.GetOrderDetailsResultDetails) Envelope {
	return Envelope{Client: o.Cloid, OrderID: o.OrderId.String(), Request: Request{Method: CancelClient, Target: o.Cloid}}
}

func (p *pilot) round(ctx context.Context, action string) (PilotReport, error) {
	var report PilotReport
	for {
		s, err := p.snapshot(ctx)
		if err != nil {
			return report, err
		}
		report, trip, err := p.observe(s)
		if err != nil {
			return report, err
		}
		if trip != "" {
			p.stop(trip)
		}

		if err = p.saveIntent(); err != nil {
			return report, err
		}
		report.Remaining = len(p.state.Wave)
		report.Halt = p.state.Halt
		report.StopID = p.state.StopID
		if p.state.Pulling {
			if len(s.Orders) == 0 {
				p.state.Pulling = false
				p.rereadUsed = false
				if err = p.saveIntent(); err != nil {
					return report, err
				}
				if action == "reset" && trip == "" {
					if err := p.reset(); err != nil {
						return report, err
					}
					report.Halt = ""
					report.StopID = ""
					return report, nil
				}
				if p.state.Halt != "" {
					return report, ErrStopped
				}
				return report, nil
			}
			if err = p.cancelWindow(ctx, s.Orders); err != nil {
				return report, err
			}
			continue
		}
		if p.state.Halt != "" {
			if action == "reset" && len(s.Orders) == 0 {
				if err := p.reset(); err != nil {
					return report, err
				}
				report.Halt = ""
				report.StopID = ""
				return report, nil
			}
			return report, ErrStopped
		}
		taken := make(map[byte]uint64)
		for _, o := range s.Orders {
			taken[o.Cloid[9]] = o.Deadline
		}
		if action == "quote" && len(p.state.Wave) == 0 {
			if err = p.plan(s); err != nil {
				return report, err
			}
		}
		action = "resume"
		if len(p.state.Wave) == 0 {
			return report, p.nonce(ctx)
		}
		step := p.state.Wave[0]
		old, next := s.lookup(step.Old), s.lookup(step.New)
		if next != nil && (next.SizeBase.String() != step.Base || next.FilledBase.Sign() != 0 || next.LimitPrice.String() != step.Limit || next.IsLong != step.Buy || next.Deadline <= uint64(s.Head.Timestamp)+1) {
			p.stop("successor changed")
			if err = p.saveIntent(); err != nil {
				return report, err
			}
			continue
		}
		if next != nil && old == nil {
			p.state.Wave = p.state.Wave[1:]
			if err = p.saveIntent(); err != nil {
				return report, err
			}
			report.Remaining = len(p.state.Wave)
			if report.Remaining == 0 {
				return report, p.nonce(ctx)
			}
			step = p.state.Wave[0]
			old, next = s.lookup(step.Old), s.lookup(step.New)
			if next != nil {
				return report, errors.New("unexpected future successor")
			}
		}
		if p.broadcasts >= p.cfg.MaxTransactions {
			return report, nil
		}
		var e Envelope
		if next != nil {
			e = cancelPilot(*old)
		} else {
			if p.state.Owned[step.New.String()] {
				p.stop("missing successor")
				if err = p.saveIntent(); err != nil {
					return report, err
				}
				continue
			}
			deadline := quoteDeadline(p.cfg, time.Unix(int64(s.Head.Timestamp), 0), step.Level, taken)
			if deadline == 0 {
				return report, nil
			}
			r := Request{Method: Place, Buy: step.Buy, Level: step.Level, Base: step.Base, Limit: step.Limit, Deadline: deadline, Priority: Renewal}
			if err = p.approve(s, r); err != nil {
				return report, err
			}
			e = Envelope{Request: r, Client: step.New}
			p.state.Owned[step.New.String()] = true
			taken[step.Level] = deadline
		}
		if err = p.send(ctx, s, e); errors.Is(err, errCross) {
			delete(p.state.Owned, step.New.String())
			p.state.Wave = p.state.Wave[1:]
			continue
		} else if err != nil {
			return report, err
		}

	}
}

// RunPilot executes at most one bounded round. Resume unfinished work before
// planning a new wave. A pull overrides all unsent work.
func RunPilot(ctx context.Context, cfg PilotConfig, action string) (PilotReport, error) {
	return runPilot(ctx, cfg, action, nil)
}

func runPilot(ctx context.Context, cfg PilotConfig, action string, afterSend func()) (PilotReport, error) {
	var empty PilotReport
	if err := cfg.validate(); err != nil {
		return empty, err
	}
	switch action {
	case "setup", "serve", "enroll", "quote", "resume", "pull", "reset":
	default:
		return empty, ErrInvalid
	}
	f, err := privateFile(cfg.KeyFile)
	if err != nil {
		return empty, err
	}
	defer f.Close()
	if err = syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		return empty, err
	}
	key, err := pilotKey(f)
	if err != nil {
		return empty, err
	}
	owner := crypto.PubkeyToAddress(key.PublicKey)
	if owner != common.HexToAddress(cfg.Account) {
		return empty, errors.New("wrong pilot key")
	}
	dir, err := os.Open(cfg.Directory)
	if err != nil {
		return empty, err
	}
	defer dir.Close()
	info, err := dir.Stat()
	if err != nil || !info.IsDir() || info.Mode().Perm() != 0700 {
		return empty, errors.New("need private journal directory")
	}
	if err = syscall.Flock(int(dir.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		return empty, err
	}
	timing := new(pilotTiming)
	client, err := gethrpc.DialOptions(ctx, cfg.RPC, gethrpc.WithHTTPClient(&http.Client{Transport: timing}))
	if err != nil {
		return empty, err
	}
	rpc := ethclient.NewClient(client)
	defer rpc.Close()
	chain, err := retryRead(ctx, func() (*big.Int, error) { return rpc.ChainID(ctx) })
	if err != nil {
		return empty, err
	}
	if chain.Cmp(big.NewInt(125)) != 0 {
		return empty, ErrInvalid
	}
	var sendRPC *ethclient.Client
	if cfg.SendRPC != "" && cfg.SendRPC != cfg.RPC {
		sendCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
		sendConn, dialErr := gethrpc.DialOptions(sendCtx, cfg.SendRPC, gethrpc.WithHTTPClient(&http.Client{}))
		if dialErr == nil {
			sendRPC = ethclient.NewClient(sendConn)
			sendChain, chainErr := sendRPC.ChainID(sendCtx)
			if chainErr != nil || sendChain.Cmp(big.NewInt(125)) != 0 {
				fmt.Println("send node unavailable, using primary")
				sendRPC.Close()
				sendRPC = nil
			}
		}
		cancel()
		if sendRPC == nil && dialErr != nil {
			fmt.Println("send node unavailable, using primary")
		}
	}
	if sendRPC != nil {
		defer sendRPC.Close()
	}
	p := pilot{timing: timing, cfg: cfg, dir: dir, rpc: rpc, sendRPC: sendRPC, sendMu: new(sync.Mutex), key: key, owner: owner, afterSend: afterSend, journalLock: new(sync.Mutex)}
	raw, err := os.ReadFile(filepath.Join(cfg.Directory, "journal.json"))
	if action == "setup" {
		if os.Getenv("OWNER_APPROVED") != "BTC_PILOT_20000" || cfg.CapitalUSD != 20000 {
			return empty, ErrApproval
		}
		if !errors.Is(err, os.ErrNotExist) {
			return empty, errors.New("setup requires unused journal directory")
		}
		return empty, p.setup(ctx)
	}
	if (action == "enroll" || action == "serve") && errors.Is(err, os.ErrNotExist) {
		p.state = pilotJournal{Owner: owner, Next: cfg.EnrollNonce, Owned: map[string]bool{}, GasUSD: new(big.Int), Started: time.Now().Unix()}
		if err = p.nonce(ctx); err != nil {
			return empty, err
		}
		s, err := p.snapshot(ctx)
		if err != nil {
			return empty, err
		}
		if len(s.Orders) > 0 || s.Position.SizeBase != nil || s.Account.EquityUsd.Cmp(dollars(cfg.CapitalUSD)) < 0 {
			return empty, errors.New("need funded flat pilot")
		}
		p.state.Open = s.Account.EquityUsd
		p.state.Peak = p.state.Open
	} else {
		if err != nil {
			return empty, err
		}
		if action == "enroll" || json.Unmarshal(raw, &p.state) != nil || p.state.Owner != owner || p.state.Owned == nil || p.state.Open == nil || p.state.Peak == nil || p.state.GasUSD == nil {
			return empty, errors.New("invalid enrollment")
		}
	}
	p.state.Epoch++
	if action == "serve" {
		p.processStarted = time.Now()
		p.loadedHalt = p.state.Halt != ""
		p.writer = newPilotJournalWriter(dir, p.journalLock)
		serveErr := p.serve(ctx)
		writerErr := p.stopWriter()
		if serveErr == nil {
			serveErr = writerErr
		}
		return empty, serveErr
	}
	// Reconcile a sent hash, but never re-sign a pending addition after a pull.
	if action == "pull" {
		p.state.Pulling = true
		p.repins = 0
		p.state.Wave = nil
		if err = p.saveIntent(); err != nil {
			return empty, err
		}
	}
	if err = p.recover(ctx); err != nil {
		return empty, err
	}
	return p.round(ctx, action)
}

func (cfg PilotConfig) level(id int, buy bool, bp int, fair, mark *big.Int) (*big.Int, *big.Int, error) {
	share := new(big.Int).Quo(dollars(cfg.MaxPositionUSD), big.NewInt(int64(cfg.Levels)))
	return quote.PilotLevel(id, buy, bp, fair, mark, dollars(cfg.LevelUSD), share, risk.Defaults().Delay)
}

// quoteDeadline keeps each level at least ten seconds behind every level
// already resting or approved in the current placement window.
func quoteDeadline(cfg PilotConfig, head time.Time, level byte, taken map[byte]uint64) uint64 {
	base := uint64(head.Unix())
	if existing, ok := taken[level]; ok {
		if existing <= base+cfg.renewLead()+1 {
			return 0
		}
		return existing
	}
	full := base + cfg.QuoteSeconds
	candidates := []uint64{full}
	for other, existing := range taken {
		if other != level && existing >= 10 {
			candidates = append(candidates, existing-10)
		}
	}
	var deadline uint64
	for _, candidate := range candidates {
		if candidate > full || candidate <= base+cfg.renewLead()+1 {
			continue
		}
		valid := true
		for other, existing := range taken {
			if other != level && (candidate > existing && candidate-existing < 10 || existing > candidate && existing-candidate < 10 || candidate == existing) {
				valid = false
				break
			}
		}
		if valid && candidate > deadline {
			deadline = candidate
		}
	}
	return deadline
}
