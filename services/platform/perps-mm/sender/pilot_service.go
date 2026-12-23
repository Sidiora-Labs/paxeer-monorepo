package sender

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/risk"
)

func (p *pilot) stopped() bool {
	_, err := os.Lstat(filepath.Join(p.cfg.Directory, "stop"))
	return !errors.Is(err, os.ErrNotExist)
}

func formatHalt(reason, incident string, ages *stalePriceAges) string {
	line := fmt.Sprintf("halt=%q incident=%s", reason, incident)
	if reason == "stale price" {
		var values stalePriceAges
		if ages != nil {
			values = *ages
		}
		line += fmt.Sprintf(" source_age_ms=%d source_bound_ms=%d pinned_head_age_ms=%d head_bound_ms=%d", values.SourceAgeMS, values.SourceBoundMS, values.PinnedHeadAgeMS, values.HeadBoundMS)
	}
	return line
}

func (p *pilot) haltLine() string {
	if p.state.Halt != "stale price" {
		return formatHalt(p.state.Halt, p.state.StopID, nil)
	}
	if !p.haveStale && p.haveLast {
		p.staleAges = p.last.freshnessAges(p.cfg, uint64(time.Now().UnixMilli()))
		p.haveStale = true
	}
	if p.haveStale {
		return formatHalt(p.state.Halt, p.state.StopID, &p.staleAges)
	}
	return formatHalt(p.state.Halt, p.state.StopID, nil)
}

// Keep ten seconds for renewal. Overlapping full orders would breach
// the three-level limit, so verify cancellation before refilling.
func (p *pilot) tick(ctx context.Context, last *pilotHead) error {

	s, err := p.snapshot(ctx)
	if err != nil {
		return err
	}
	if s.Head.Number < last.Number || s.Head.Number == last.Number && s.Head.Hash != last.Hash {
		return errors.New("head regression")
	}
	if p.stopped() {
		p.stop("operator stop")
	}
	report, trip, err := p.observe(s)
	if err != nil {
		return err
	}
	// Discard an aged pin without a second frame inside the same step.
	// A stale source still requires a verified pull.
	if trip == "stale price" && s.validAtReadStart && p.state.Halt == "" &&
		time.Now().UnixMilli() < int64(s.Feed.TimestampMs+p.cfg.PriceSeconds*1000) {
		return p.saveBackground()
	}
	// A stale pin may get one fresh, independently pinned price read.
	if rereadEligible(p, s, trip) {
		p.rereadUsed = true
		if ok := p.reread(ctx, s); ok {
			return p.save()
		}
	}
	if trip != "" {
		p.stop(trip)
	} else {
		p.rereadUsed = false
	}
	if p.state.Halt != "" {
		return ErrStopped
	}
	if s.Head == *last {
		return nil
	}
	*last = s.Head
	fmt.Printf("head=%d orders=%d inventory=%s daily=%s peak=%s\n", report.Height, report.Orders, report.Inventory, report.Daily, report.Peak)
	if err = p.saveBackground(); err != nil {
		return err
	}
	port, err := p.portfolio(s)
	if err != nil {
		return err
	}
	if err = risk.PilotAdmission(port, risk.Raw(s.Account.EquityUsd), risk.Units(p.cfg.MaxPositionUSD)); err != nil {
		return err
	}
	// Bound preflight and probe retries by both clocks. A committed
	// prefix must still be reconciled even after these prices expire.
	bound := time.Unix(int64(s.Head.Timestamp)+5, 0)
	if p.priceUntil.Before(bound) {
		bound = p.priceUntil
	}
	ctx = context.WithValue(ctx, retryUntil{}, bound)
	// A crossed quote always starts a full pull before any renewal decision.
	crossed := false
	for _, o := range s.Orders {
		if o.IsLong && o.LimitPrice.Cmp(s.Feed.IndexPrice) >= 0 || !o.IsLong && o.LimitPrice.Cmp(s.Feed.IndexPrice) <= 0 {
			crossed = true
			break
		}
	}
	if crossed {
		p.state.Pulling = true
		p.repins = 0
		p.state.Wave = nil
		if err = p.saveBackground(); err != nil {
			return err
		}
		return p.cancelWindow(ctx, s.Orders)
	}
	if p.state.Pulling {
		if len(s.Orders) > 0 {
			return p.cancelWindow(ctx, s.Orders)
		}
		p.state.Pulling = false
	}
	var dueLevel byte
	var dueDeadline uint64
	for _, o := range s.Orders {
		if o.Deadline > uint64(time.Now().Unix())+p.cfg.renewLead() {
			continue
		}
		if dueLevel == 0 || o.Deadline < dueDeadline {
			dueLevel, dueDeadline = o.Cloid[9], o.Deadline
		}
	}
	if dueLevel != 0 {
		level := make([]c.GetOrderDetailsResultDetails, 0, 2)
		for _, o := range s.Orders {
			if o.Cloid[9] == dueLevel {
				level = append(level, o)
			}
		}
		return p.cancelWindow(ctx, level)
	}
	if len(s.Orders) == 2*p.cfg.Levels {
		return nil
	}
	// Do not enter approval on a pin without time for even one
	// preflight, simulation and send. Existing orders retain their expiry.
	if !p.fits(ctx, s, 0, 3) {
		fmt.Println("skip plan budget")
		return nil
	}
	p.state.Wave = nil
	if err = p.plan(s); err != nil {
		return err
	}
	steps := p.state.Wave
	p.state.Wave = nil
	return p.addWindow(ctx, s, steps)
}

func (cfg PilotConfig) renewLead() uint64 { return min(10, cfg.QuoteSeconds/2) }

func (p *pilot) serve(ctx context.Context) (err error) {
	if p.writer != nil {
		defer func() {
			if e := p.stopWriter(); err == nil {
				err = e
			}
		}()
	}
	// A restart always reconciles and clears old quotes before new approvals.
	// Crash recovery must re-enumerate. Cached IDs may have expired offline.
	p.state.Resting = nil
	p.state.Pulling = true
	p.repins = 0
	p.state.Wave = nil
	if err := p.save(); err != nil {
		return err
	}
	var last pilotHead
	for {
		var err error
		startupLatch := last.Number == 0 && p.state.Halt != ""
		if last.Number == 0 {
			_, read, _ := p.timing.stats()
			step, cancel := context.WithTimeout(ctx, p.budget(read))
			err = p.recover(step)
			if err == nil {
				action := "pull"
				if p.state.Halt != "" {
					action = "reset"
				}
				_, err = p.round(step, action)
				if err == nil {
					startupLatch = false
				}
			}
			cancel()
		}
		if err == nil {
			p.broadcasts = 0
			err = p.measuredTick(ctx, &last)
		}
		if errors.Is(err, errReadBusy) && ctx.Err() == nil && !p.stopped() {
			// Keep an existing incident intact. On startup repeat recovery,
			// including the operator reset check, before any normal tick.
			if !p.priceUntil.IsZero() && !time.Now().Before(p.priceUntil) {
				p.stop("stale price")
			} else {
				fmt.Println("skip busy step")
				err = nil
			}
		}
		if err != nil || ctx.Err() != nil {
			fmt.Printf("draining cause=%v\n", err)
			reason := "admission failure"
			if ctx.Err() != nil {
				reason = "signal"
			} else if p.stopped() {
				reason = "operator stop"
			} else if p.state.Halt != "" {
				reason = p.state.Halt
			} else if errors.Is(err, context.DeadlineExceeded) {
				reason = "watchdog timeout"
			} else if errors.Is(err, errExpiredApproval) {
				reason = "expired approval"
			}
			settledBefore := p.settled()
			cancellationsOnly := reason == "watchdog timeout" && cancellationDrain(p.state.Attempts)
			p.stop(reason)
			if e := p.save(); e != nil {
				return e
			}
			fmt.Println(p.haltLine())
			drainStarted := time.Now()
			clean := p.emergency(drainStarted)
			if !healAllowed(startupLatch, reason, settledBefore, cancellationsOnly, clean, p.settled()) || !transient(p.state.Halt) {
				return ErrStopped
			}
			if err = p.heal(ctx, &last, drainStarted); err != nil {
				return err
			}
			continue
		}
		select {
		case <-ctx.Done():
		case <-time.After(100 * time.Millisecond):
		}
	}
}

func (p *pilot) emergency(started time.Time) bool {
	clean := true
	for {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		err := p.recover(ctx)
		if err == nil {
			var r PilotReport
			r, err = p.round(ctx, "pull")
			if errors.Is(err, ErrStopped) && r.Height != 0 && r.Orders == 0 {
				cancel()
				fmt.Printf("halt verified zero height=%d inventory=%s\n", r.Height, r.Inventory)
				if time.Since(started) >= time.Minute {
					clean = false
				}
				return clean
			}
		}
		if !drainRoundClean(err) || time.Since(started) >= time.Minute {
			clean = false
		}
		cancel()
		fmt.Println("unverified drain, retrying", err)
		time.Sleep(250 * time.Millisecond)
	}
}

// A drain round is clean only when every cause is a retryable read exhaustion.
func drainRoundClean(err error) bool {
	if err == nil {
		return false
	}
	if joined, ok := err.(interface{ Unwrap() []error }); ok {
		causes := joined.Unwrap()
		if len(causes) == 0 {
			return false
		}
		for _, cause := range causes {
			if !drainRoundClean(cause) {
				return false
			}
		}
		return true
	}
	if wrapped, ok := err.(interface{ Unwrap() error }); ok {
		return drainRoundClean(wrapped.Unwrap())
	}
	return errors.Is(err, errReadBusy) || errors.Is(err, context.DeadlineExceeded)
}

var errExpiredApproval = errors.New("expired approval")

func transient(reason string) bool {
	switch reason {
	case "watchdog timeout", "stale price", "expired approval":
		return true
	}
	return false
}

func cancellationDrain(attempts []pilotAttempt) bool {
	found := false
	for _, a := range attempts {
		if a.Block != 0 {
			continue
		}
		found = true
		if a.Intent.Request.Method != CancelClient && a.Intent.Request.Method != Cancel {
			return false
		}
	}
	return found
}

func healAllowed(startupLatch bool, reason string, settledBefore, cancellationsOnly, clean, settledAfter bool) bool {
	if startupLatch || !transient(reason) || !clean || !settledAfter {
		return false
	}
	return settledBefore || reason == "watchdog timeout" && cancellationsOnly
}

func (p *pilot) settled() bool {
	a := p.state.Attempts
	return len(a) == 0 || a[len(a)-1].Block != 0
}

func (p *pilot) restartSlot(now int64) bool {
	recent := p.state.Restarts[:0]
	for _, t := range p.state.Restarts {
		if t > now-3600 {
			recent = append(recent, t)
		}
	}
	p.state.Restarts = recent
	if len(recent) >= 12 {
		return false
	}
	p.state.Restarts = append(recent, now)
	return true
}

// Only the process which verified a clean drain may release its own
// transient latch. A restart with any existing incident requires reset.
func (p *pilot) heal(ctx context.Context, last *pilotHead, drainStarted time.Time) error {
	for {
		select {
		case <-ctx.Done():
			return ErrStopped
		case <-time.After(250 * time.Millisecond):
		}
		if p.stopped() || !transient(p.state.Halt) || !p.settled() {
			return ErrStopped
		}
		_, read, _ := p.timing.stats()
		step, cancel := context.WithTimeout(ctx, p.budget(read))
		s, err := p.snapshot(step)
		if err == nil {
			err = p.nonce(step)
		}
		cancel()
		if errors.Is(err, errReadBusy) || errors.Is(err, context.DeadlineExceeded) {
			if time.Since(drainStarted) < time.Minute {
				continue
			}
		}
		if err != nil {
			return err
		}
		if len(s.Orders) != 0 {
			p.stop("orders after drain")
			if err = p.save(); err != nil {
				return err
			}
			p.emergency(time.Now())
			return ErrStopped
		}
		if s.Head.Number <= last.Number {
			return ErrStopped
		}
		_, trip, err := p.observe(s)
		if err != nil {
			return err
		}
		if trip == "stale price" {
			if err = p.save(); err != nil {
				return err
			}
			continue
		}
		if trip != "" {
			p.stop(trip)
			if err = p.save(); err != nil {
				return err
			}
			return ErrStopped
		}
		port, err := p.portfolio(s)
		if err != nil {
			return err
		}
		if err = risk.PilotAdmission(port, risk.Raw(s.Account.EquityUsd), risk.Units(p.cfg.MaxPositionUSD)); err != nil {
			return err
		}
		if ctx.Err() != nil || p.stopped() || !s.fresh(p.cfg) || !p.restartSlot(time.Now().Unix()) {
			return ErrStopped
		}
		*last = s.Head
		p.state.Halt, p.state.StopID = "", ""
		if err = p.save(); err != nil {
			return err
		}
		fmt.Printf("resuming height=%d restarts_hour=%d\n", s.Head.Number, len(p.state.Restarts))
		return nil
	}
}
