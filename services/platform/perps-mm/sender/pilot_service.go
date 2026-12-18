package sender

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/risk"
)

func (p *pilot) stopped() bool {
	_, err := os.Lstat(filepath.Join(p.cfg.Directory, "stop"))
	return !errors.Is(err, os.ErrNotExist)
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
	// A pinned head can age out during the detail reads. Never use it for
	// admission. Repin once under the same watchdog only when the complete
	// index validation passed at read start. A stale source at acquisition,
	// loss trip or operator stop must never be retried.
	if trip == "stale price" && s.validAtReadStart && p.state.Halt == "" {
		old := s.Head
		s, err = p.snapshot(ctx)
		if err != nil {
			return err
		}
		if s.Head.Number < old.Number || s.Head.Number == old.Number && s.Head.Hash != old.Hash {
			return errors.New("head regression on refresh")
		}
		if p.stopped() {
			p.stop("operator stop")
		}
		report, trip, err = p.observe(s)
		if err != nil {
			return err
		}
	}
	if trip != "" {
		p.stop(trip)
	}
	if p.state.Halt != "" {
		return ErrStopped
	}
	if s.Head == *last {
		return nil
	}
	*last = s.Head
	fmt.Printf("head=%d orders=%d inventory=%s daily=%s peak=%s\n", report.Height, report.Orders, report.Inventory, report.Daily, report.Peak)
	if err = p.save(); err != nil {
		return err
	}
	port, err := p.portfolio(s)
	if err != nil {
		return err
	}
	if err = risk.PilotAdmission(port, risk.Raw(s.Account.EquityUsd), risk.Units(p.cfg.MaxPositionUSD)); err != nil {
		return err
	}
	for _, o := range s.Orders {
		if o.Deadline <= uint64(time.Now().Unix())+p.cfg.renewLead() ||
			(o.IsLong && o.LimitPrice.Cmp(s.Feed.IndexPrice) >= 0) || (!o.IsLong && o.LimitPrice.Cmp(s.Feed.IndexPrice) <= 0) {
			p.state.Pulling = true
			p.state.Wave = nil
			if err = p.save(); err != nil {
				return err
			}
			return p.cancelWindow(ctx, s.Orders)
		}
	}
	if p.state.Pulling {
		if len(s.Orders) > 0 {
			return p.cancelWindow(ctx, s.Orders)
		}
		p.state.Pulling = false
	}
	if len(s.Orders) == 2*p.cfg.Levels {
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

func (p *pilot) serve(ctx context.Context) error {
	// A restart always reconciles and clears old quotes before new approvals.
	// Crash recovery must re-enumerate. Cached IDs may have expired offline.
	p.state.Resting = nil
	p.state.Pulling = true
	p.state.Wave = nil
	if err := p.save(); err != nil {
		return err
	}
	var last pilotHead
	for {
		var err error
		if last.Number == 0 {
			step, cancel := context.WithTimeout(ctx, time.Duration(p.cfg.PriceSeconds)*time.Second)
			err = p.recover(step)
			if err == nil {
				action := "pull"
				if p.state.Halt != "" {
					action = "reset"
				}
				_, err = p.round(step, action)
			}
			cancel()
		}
		// Recovery and fresh admission each have their own bounded watchdog.
		step, cancel := context.WithTimeout(ctx, time.Duration(p.cfg.PriceSeconds)*time.Second)
		if err == nil {
			p.broadcasts = 0
			err = p.tick(step, &last)
		}
		cancel()
		if err != nil || ctx.Err() != nil {
			fmt.Printf("draining cause=%v\n", err)
			reason := "watchdog or admission failure"
			if ctx.Err() != nil {
				reason = "signal"
			} else if p.stopped() {
				reason = "operator stop"
			}
			p.stop(reason)
			if e := p.save(); e != nil {
				return e
			}
			fmt.Printf("halt=%q incident=%s\n", p.state.Halt, p.state.StopID)
			return p.emergency()
		}
		select {
		case <-ctx.Done():
		case <-time.After(100 * time.Millisecond):
		}
	}
}

func (p *pilot) emergency() error {
	for {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		err := p.recover(ctx)
		if err == nil {
			var r PilotReport
			r, err = p.round(ctx, "pull")
			if errors.Is(err, ErrStopped) && r.Orders == 0 {
				cancel()
				fmt.Printf("halt verified zero height=%d inventory=%s\n", r.Height, r.Inventory)
				return ErrStopped
			}
		}
		cancel()
		fmt.Println("unverified drain, retrying", err)
		time.Sleep(250 * time.Millisecond)
	}
}
