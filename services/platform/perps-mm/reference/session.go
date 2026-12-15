package reference

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"time"
	_ "time/tzdata"
)

type Status string

const (
	Unknown Status = "unknown"
	Closed  Status = "closed"
	Closing Status = "closing soon"
	Open    Status = "open"
)

type Session struct {
	Symbol         string
	Status         Status
	StartMS, EndMS int64
	Pull           bool
}

func (s Session) Active() bool { return s.Status == Open || s.Status == Closing }
func (s Session) MayAdd() bool { return s.Status == Open && !s.Pull }

// Hours are local, half-open intervals. Split overnight sessions at midnight.
type Hours struct{ Start, End string }
type Calendar struct {
	Symbol, Zone, From, Through string
	Example, Verified           bool
	Weekly                      map[string][]Hours
	Holidays                    []string
	Overrides                   map[string][]Hours
	Breaks                      []Hours
}
type Halt struct{ StartMS, EndMS int64 }

func ParseCalendar(data []byte) (Calendar, error) {
	var cal Calendar
	d := json.NewDecoder(bytes.NewReader(data))
	d.DisallowUnknownFields()
	if err := d.Decode(&cal); err != nil {
		return cal, err
	}
	if d.Decode(new(any)) != io.EOF || !cal.valid() {
		return Calendar{}, errors.New("invalid calendar")
	}
	return cal, nil
}

func (cal Calendar) valid() bool {
	date := func(s string) bool { _, err := time.Parse(time.DateOnly, s); return err == nil }
	if !sessionSymbol(cal.Symbol) || cal.Zone == "" || cal.Zone == "Local" || !date(cal.From) || !date(cal.Through) || cal.From > cal.Through || len(cal.Weekly) == 0 {
		return false
	}
	if _, err := time.LoadLocation(cal.Zone); err != nil {
		return false
	}
	valid := func(hours []Hours) bool {
		last := ""
		for _, h := range hours {
			if h.Start < last || h.Start >= h.End {
				return false
			}
			for _, s := range []string{h.Start, h.End} {
				if s == "24:00" {
					continue
				}
				if t, e := time.Parse("15:04", s); e != nil || t.Format("15:04") != s {
					return false
				}
			}
			last = h.End
		}
		return true
	}
	for day, h := range cal.Weekly {
		if _, err := time.Parse("Mon", day); err != nil || !valid(h) {
			return false
		}
	}
	for day, h := range cal.Overrides {
		if !date(day) || !valid(h) {
			return false
		}
	}
	for _, day := range cal.Holidays {
		if !date(day) {
			return false
		}
	}
	return valid(cal.Breaks)
}

func (cal Calendar) at(ms int64) Session {
	if !cal.valid() || cal.Example || !cal.Verified {
		return Session{Status: Unknown}
	}
	loc, _ := time.LoadLocation(cal.Zone)
	t := time.UnixMilli(ms).In(loc)
	date := t.Format(time.DateOnly)
	if date < cal.From || date > cal.Through {
		return Session{Status: Unknown}
	}
	for _, d := range cal.Holidays {
		if d == date {
			return Session{Status: Closed}
		}
	}
	hours, ok := cal.Overrides[date]
	if !ok {
		hours = cal.Weekly[t.Format("Mon")]
	}
	instant := func(s string) int64 {
		if s == "24:00" {
			return time.Date(t.Year(), t.Month(), t.Day()+1, 0, 0, 0, 0, loc).UnixMilli()
		}
		layout := time.DateOnly + " 15:04"
		str := date + " " + s
		v, e := time.ParseInLocation(layout, str, loc)
		if e != nil || v.Format(layout) != str || v.Add(time.Hour).Format(layout) == str || v.Add(-time.Hour).Format(layout) == str {
			return 0
		}
		return v.UnixMilli()
	}
	for _, h := range hours {
		a, b := instant(h.Start), instant(h.End)
		if a == 0 || b == 0 || a >= b {
			return Session{Status: Unknown}
		}
		if ms < a || ms >= b {
			continue
		}
		for _, pause := range cal.Breaks {
			x, y := instant(pause.Start), instant(pause.End)
			if x == 0 || y == 0 || x >= y {
				return Session{Status: Unknown}
			}
			if ms < x {
				b = min(b, x)
			} else if ms >= y {
				a = max(a, y)
			} else {
				return Session{Status: Closed}
			}
		}
		return Session{Status: Open, StartMS: a, EndMS: b}
	}
	return Session{Status: Closed}
}

// SessionAt intersects underlying, feed and executable exit. A nil halt list
// means unknown halt state. An explicit empty list means no known halts.
func SessionAt(c Config, ms int64, underlying, feed, exit Calendar, halts []Halt) Session {
	s := Session{Symbol: c.Symbol, Status: Unknown, Pull: true}
	if !c.Valid() || ms <= 0 || halts == nil {
		return s
	}
	a, b := int64(1), int64(1<<63-1)
	if sessionSymbol(c.Symbol) {
		closed := false
		for _, cal := range []Calendar{underlying, feed, exit} {
			if cal.Symbol != c.Symbol {
				return s
			}
			window := cal.at(ms)
			if window.Status == Unknown {
				return s
			}
			closed = closed || window.Status == Closed
			a = max(a, window.StartMS)
			b = min(b, window.EndMS)
		}
		if closed {
			s.Status = Closed
			return s
		}
	}
	for _, h := range halts {
		if h.StartMS <= 0 || h.EndMS != 0 && h.EndMS <= h.StartMS {
			return s
		}
		if ms < h.StartMS {
			b = min(b, h.StartMS)
		} else if h.EndMS == 0 || ms < h.EndMS {
			s.Status = Closed
			return s
		} else {
			a = max(a, h.EndMS)
		}
	}
	s.StartMS, s.EndMS = a, b
	s.Status = Open
	if b-ms <= c.ReduceMS {
		s.Status = Closing
	}
	s.Pull = b-ms <= c.PullMS
	return s
}
