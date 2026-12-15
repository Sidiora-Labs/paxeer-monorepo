package controls

import (
	"os"
	"slices"
	"strings"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/risk"
)

type Command struct {
	ID, Kind, Person, Reason string
	Market                   int
	Name                     string
	Value                    int64
	Evidence, Rollback       string
	ExpiresMS                int64
	Tested, IncidentCleared  bool
}

func present(path string) bool {
	info, err := os.Lstat(path)
	return err == nil && (info.Mode() == 0400 || info.Mode() == 0600)
}

func restartLimit() int64 { return risk.Defaults().RestartBP }

func (d *Desk) Execute(now int64, q Command) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	if !present(d.auth) || d.closed || d.blocked || strings.TrimSpace(q.ID) == "" || strings.TrimSpace(q.Person) == "" || strings.TrimSpace(q.Reason) == "" {
		return ErrCommand
	}
	if prev, ok := d.commands[q.ID]; ok {
		if prev == q {
			return nil
		}
		return ErrCommand
	}
	switch q.Kind {
	case "stop", "pull-all", "reduce-only":
	case "pull":
		if !slices.Contains(d.cfg.Markets, q.Market) {
			return ErrCommand
		}
	case "set", "resume":
		if !q.Tested || q.Evidence == "" || q.Rollback == "" || q.ExpiresMS <= now || q.ExpiresMS > d.cfg.ExpiresMS {
			return ErrCommand
		}
		if q.Kind == "resume" {
			wait := risk.Defaults().ResumeMS
			for _, mode := range d.mode {
				if mode == "stop" {
					wait = risk.Defaults().ResetMS
				}
			}
			if len(d.gaps) > 0 || len(d.mode) == 0 || !q.IncidentCleared || d.cleanSince == 0 || now-d.cleanSince < wait || now-d.lastClean > d.cfg.DecisionMS {
				return ErrUnsafe
			}
		}
	default:
		return ErrCommand
	}
	return d.append(event{MS: now, Kind: "command", Reason: q.Reason, Command: &q})
}

func (d *Desk) Mode(id int) string {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.blocked || d.closed || !slices.Contains(d.cfg.Markets, id) {
		return "stop"
	}
	return d.mode[id]
}

// Tick returns the only service answer. It never clears a restriction.
// Stop is account-wide. Pull and reduce-only remain market scoped.
func (d *Desk) Tick(now int64, inputs map[int]Evidence) ([]Health, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	c := d.cfg
	var answers []Health
	hard, clean := false, true
	for _, id := range c.Markets {
		x := inputs[id]
		h := inspect(c, id, now, x)
		if len(d.gaps) > 0 {
			h.trip("stop", "unreconciled day")
		}
		if prev, ok := d.health[id]; ok {
			if h.Cursor.Sequence < prev.Cursor.Sequence || h.Cursor.Sequence == prev.Cursor.Sequence && h.Cursor.Digest != prev.Cursor.Digest {
				h.trip("stop", "journal cursor")
			}
			if prev.Head.Hash == h.Head.Hash && prev.AtMS < now && h.Ages.Frame < plus(prev.Ages.Frame, now-prev.AtMS) {
				h.trip("stop", "frame clock")
			}
			if prev.Head.Height > h.Head.Height || prev.Head.Height == h.Head.Height && prev.Head.Hash != h.Head.Hash || prev.Head.Height+1 == h.Head.Height && prev.Head.Hash != h.Head.Parent {
				h.trip("stop", "rewind")
			}
			if !h.Ready && !prev.Ready && prev.Head.Height != h.Head.Height {
				h.Page = true
			}
		}
		if d.overrideExpiry > 0 {
			h.UntilMS = min(h.UntilMS, d.overrideExpiry)
		}
		if d.overrideExpiry > 0 && now >= d.overrideExpiry {
			h.trip("stop", "override expired")
		}
		if len(answers) > 0 && answers[0].Head != h.Head {
			h.trip("stop", "mixed height")
		}
		if h.Action == "stop" {
			hard = true
		}
		if h.Action != "" || len(h.IDs) > 0 || len(h.Pending) > 0 || x.Risk == nil || x.Risk.Action != risk.Normal || !x.RecoveryClear {
			clean = false
		}
		answers = append(answers, h)
	}
	for i := range answers {
		h := &answers[i]
		if hard && h.Action != "stop" {
			h.trip("stop", "account")
		}
		mode := d.mode[h.Market]
		if mode == "stop" && h.Action != "stop" || mode == "pull" && h.Action == "" {
			h.trip(mode, "latched")
		}
		if mode == "reduce-only" && h.Action == "" {
			h.Service = "reducing"
			h.Ready = false
		}
		h.Digest = digest(struct {
			Config   Config
			Evidence Evidence
			Answer   Health
		}{c, inputs[h.Market], *h})
	}
	if err := d.append(event{MS: now, Kind: "tick", Health: answers}); err != nil {
		return nil, err
	}
	if !clean {
		d.cleanSince = 0
	} else {
		if d.cleanSince == 0 || now-d.lastClean > c.HeadMS+c.DecisionMS {
			d.cleanSince = now
		}
		d.lastClean = now
	}
	return answers, nil
}

// MayAdd is a veto only. Risk and sender admission remain mandatory. An
// expired monitor sample, unobserved head or journal fault fences new work.
func (d *Desk) MayAdd(now int64, id int, hash string, scaleBP int64) bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	h, ok := d.health[id]
	return ok && !d.blocked && !d.closed && d.mode[id] == "" && h.Head.Hash == hash && now >= d.last && now < h.UntilMS && now < d.cfg.ExpiresMS && (d.overrideExpiry == 0 || now < d.overrideExpiry) && scaleBP > 0 && scaleBP <= 10000 && (d.restartBP == 0 || scaleBP <= d.restartBP)
}
