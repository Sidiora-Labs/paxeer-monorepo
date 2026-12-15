package controls

import (
	"encoding/json"
	"errors"
	"os"
	"slices"
	"sync"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
)

const auditSource = "controls/audit/v1"

type event struct {
	MS                             int64
	Kind, Reason, OldHash, NewHash string
	Command                        *Command
	Health                         []Health
	Proof                          *Proof
	Ledger                         *Ledger
	Bridge                         *Bridge
}

// A Desk is single-writer. The durable event is also the state transition.
// Unclean sessions require recovery even when the failed append wrote zero bytes.
type Desk struct {
	mu                    sync.Mutex
	cfg                   Config
	journal               *recorder.Journal
	auth                  string
	blocked, closed       bool
	last, start           int64
	mode                  map[int]string
	gaps                  map[string]bool
	commands              map[string]Command
	health                map[int]Health
	cleanSince, lastClean int64
	overrideExpiry        int64
	restartBP             int64
}

func replay(path string, visit func(event) error) error {
	_, err := recorder.Replay(path, func(x recorder.Entry) error {
		if len(x.Batch.Records) != 1 {
			return recorder.ErrCorrupt
		}
		r := x.Batch.Records[0]
		var ev event
		if r.Input == nil || r.Input.Source != auditSource || json.Unmarshal([]byte(r.Input.Normalized["event"]), &ev) != nil || ev.MS != r.Clock.UTC/1e6 {
			return recorder.ErrCorrupt
		}
		return visit(ev)
	})
	return err
}

func Open(path, auth string, c Config, now int64) (*Desk, error) {
	if !c.Valid() || now <= 0 {
		return nil, ErrUnsafe
	}
	c.Markets = slices.Clone(c.Markets)
	_, check := recorder.Replay(path, nil)
	torn := errors.Is(check, recorder.ErrTorn)
	if !torn && check != nil && !os.IsNotExist(check) {
		return nil, check
	}
	j, err := recorder.Open(path)
	if err != nil {
		return nil, err
	}
	d := &Desk{cfg: c, journal: j, auth: auth, mode: map[int]string{}, gaps: map[string]bool{}, commands: map[string]Command{}, health: map[int]Health{}, start: now}
	dirty := false
	err = replay(path, func(e event) error {
		if e.MS < d.last || e.OldHash != digest(d.cfg) {
			return ErrUnsafe
		}
		d.apply(e)
		if e.NewHash != digest(d.cfg) {
			return ErrUnsafe
		}
		dirty = e.Kind != "close"
		return nil
	})
	if err == nil {
		e := event{MS: now, Kind: "open"}
		if dirty || torn {
			e.Kind = "recovery"
			e.Reason = "journal write failure or unclean shutdown"
		}
		err = d.append(e)
	}
	if err != nil {
		j.Close()
		return nil, err
	}
	return d, nil
}

func (d *Desk) append(e event) error {
	if d.closed || d.blocked || e.MS < d.last || e.MS <= 0 || e.MS > int64(^uint64(0)>>1)/1e6 {
		d.blocked = true
		return ErrUnsafe
	}
	e.OldHash = digest(d.cfg)
	e.NewHash = e.OldHash
	if q := e.Command; q != nil && q.Kind == "set" {
		next, err := d.cfg.change(q.Name, q.Value)
		if err != nil {
			return err
		}
		e.NewHash = digest(next)
	}
	b, err := json.Marshal(e)
	if err != nil {
		d.blocked = true
		return err
	}
	clock := recorder.Clock{Session: "controls/" + time.UnixMilli(d.start).UTC().Format(time.RFC3339Nano), UTC: e.MS * 1e6, Elapsed: (e.MS - d.start) * 1e6}
	_, err = d.journal.Append(recorder.Batch{Records: []recorder.Record{{Clock: clock, Input: &recorder.Input{Source: auditSource, Normalized: recorder.Fields{"event": string(b)}}}}})
	if err != nil {
		d.blocked = true
		return err
	}
	d.apply(e)
	return nil
}

func (d *Desk) Close() error {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.closed {
		return ErrUnsafe
	}
	err := d.append(event{MS: d.last, Kind: "close"})
	d.closed = true
	return errors.Join(err, d.journal.Close())
}

func (d *Desk) tighten(id int, action string) {
	if action == "stop" || action == "pull" && d.mode[id] != "stop" || action == "reduce-only" && d.mode[id] == "" {
		d.mode[id] = action
	}
}
func (d *Desk) all(action string) {
	for _, id := range d.cfg.Markets {
		d.tighten(id, action)
	}
}

func (d *Desk) apply(e event) {
	d.last = e.MS
	switch e.Kind {
	case "open", "recovery":
		clear(d.health)
		d.cleanSince = 0
		d.lastClean = 0
		if e.Kind == "recovery" {
			d.all("stop")
		}
	case "tick":
		for _, h := range e.Health {
			d.health[h.Market] = h
			d.tighten(h.Market, h.Action)
		}
	case "command":
		q := *e.Command
		d.commands[q.ID] = q
		switch q.Kind {
		case "stop", "reduce-only":
			d.all(q.Kind)
		case "pull-all":
			d.all("pull")
		case "pull":
			d.tighten(q.Market, "pull")
		case "resume":
			clear(d.mode)
			d.restartBP = restartLimit()
		case "set":
			d.cfg, _ = d.cfg.change(q.Name, q.Value)
			if d.overrideExpiry == 0 || q.ExpiresMS < d.overrideExpiry {
				d.overrideExpiry = q.ExpiresMS
			}
		}
		clear(d.health)
		d.cleanSince = 0
	case "ledger":
		if e.Bridge.Stop {
			d.gaps[e.Ledger.Day] = true
			d.all("stop")
			d.cleanSince = 0
		} else {
			delete(d.gaps, e.Ledger.Day)
		}
	case "residual":
		if !e.Proof.Clear {
			d.cleanSince = 0
		}
	}
}
