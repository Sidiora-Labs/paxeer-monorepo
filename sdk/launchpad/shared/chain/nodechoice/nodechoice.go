// Package nodechoice keeps a primary RPC usable while it falls behind.
package nodechoice

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

var errWrongChain = errors.New("wrong chain")

const (
	// probeInterval keeps failover detection close to the product's one-second freshness target.
	probeInterval = time.Second
	// probeTimeout is longer than probeInterval: a node that falls behind also answers more slowly,
	// and a reading cut off too early would start the count of late readings again.
	probeTimeout   = 1500 * time.Millisecond
	lateToSecond   = int64(10)
	recoverToFirst = int64(3)
	recoverWindow  = time.Minute
	stillWindow    = 10 * time.Second
	// committedLagMinimum ignores small growth that stays below the ten-second chain delay.
	committedLagMinimum = uint64(60)
)

// Options allows tests and services to supply the logger and clock without adding a dependency.
type Options struct {
	Logger *slog.Logger
	Now    func() time.Time
	// Interval and ProbeTimeout are test hooks. Their defaults are the production bounds above.
	Interval     time.Duration
	ProbeTimeout time.Duration
	// CommittedHeight supplies the newest height durably accepted by the
	// consumer. It is optional and only affects safety while using second.
	CommittedHeight func() uint64
}

// Choice selects the endpoint used for requests addressed to first.
type Choice struct {
	first, second    *url.URL
	logger           *slog.Logger
	now              func() time.Time
	chosen           atomic.Int32
	openingDone      chan struct{}
	late             atomic.Int64
	mu               sync.Mutex
	lateReads        int
	recoverSince     time.Time
	firstHeight      uint64
	secondHeight     uint64
	secondSeen       time.Time
	secondChain      bool
	secondFails      int
	announced        bool
	interval         time.Duration
	probeTimeout     time.Duration
	committedHeight  func() uint64
	harmSince        time.Time
	harmSamples      []committedLagSample
	forcedFirstUntil time.Time
	firstTop         uint64
	firstMoved       time.Time
}

type committedLagSample struct {
	at       time.Time
	distance uint64
}

// New constructs a chooser. An empty or equal second endpoint preserves the old single-node behavior.
func New(first, second string, options Options) *Choice {
	firstURL, _ := url.Parse(first)
	secondURL, _ := url.Parse(second)
	c := &Choice{first: firstURL, second: secondURL, logger: options.Logger, now: options.Now, committedHeight: options.CommittedHeight, openingDone: make(chan struct{})}
	if c.logger == nil {
		c.logger = slog.Default()
	}
	if c.now == nil {
		c.now = time.Now
	}
	c.interval, c.probeTimeout = options.Interval, options.ProbeTimeout
	if c.interval <= 0 {
		c.interval = probeInterval
	}
	if c.probeTimeout <= 0 {
		c.probeTimeout = probeTimeout
	}
	c.chosen.Store(0)
	return c
}

// SetCommittedHeight installs the optional durable-height source after the
// chooser has been constructed. The indexer creates its durable watermark
// after opening the provider and then supplies it here.
func (c *Choice) SetCommittedHeight(fn func() uint64) {
	if c == nil {
		return
	}
	c.mu.Lock()
	c.committedHeight = fn
	c.mu.Unlock()
}

func (c *Choice) usable() bool {
	return c != nil && c.first != nil && c.second != nil && c.second.String() != "" && c.second.String() != c.first.String()
}

// WaitOpening waits for the first complete pair of node probes. The opening
// decision is intentionally bounded by the caller so a dead fallback cannot
// delay service startup indefinitely. A single-node configuration is ready
// immediately.
func (c *Choice) WaitOpening(ctx context.Context) bool {
	if c == nil || !c.usable() {
		return true
	}
	if ctx == nil {
		ctx = context.Background()
	}
	select {
	case <-c.openingDone:
		return true
	case <-ctx.Done():
		// A simultaneous reading may already have committed the decision.
		c.mu.Lock()
		defer c.mu.Unlock()
		if c.openingReadyLocked() {
			return true
		}
		// First is the default until a complete pair selects otherwise.
		close(c.openingDone)
		return false
	}
}

// Transport wraps base and rewrites only requests addressed to the first endpoint.
func (c *Choice) Transport(base http.RoundTripper) http.RoundTripper {
	if !c.usable() {
		return base
	}
	if base == nil {
		base = http.DefaultTransport
	}
	return &transport{choice: c, base: base}
}

type transport struct {
	choice *Choice
	base   http.RoundTripper
}

func (t *transport) RoundTrip(req *http.Request) (*http.Response, error) {
	if t.choice.chosen.Load() == 1 && sameEndpoint(req.URL, t.choice.first) {
		clone := req.Clone(req.Context())
		clone.URL = cloneURL(clone.URL, t.choice.second)
		clone.Host = t.choice.second.Host
		return t.base.RoundTrip(clone)
	}
	return t.base.RoundTrip(req)
}

func sameEndpoint(got, want *url.URL) bool {
	if got == nil || want == nil || got.Scheme != want.Scheme || got.Host != want.Host {
		return false
	}
	gotPath, wantPath := got.EscapedPath(), want.EscapedPath()
	if gotPath == "" {
		gotPath = "/"
	}
	if wantPath == "" {
		wantPath = "/"
	}
	return gotPath == wantPath && got.RawQuery == want.RawQuery
}

func cloneURL(got, endpoint *url.URL) *url.URL {
	u := *got
	u.Scheme, u.Host = endpoint.Scheme, endpoint.Host
	u.Path, u.RawPath, u.RawQuery = endpoint.Path, endpoint.RawPath, endpoint.RawQuery
	return &u
}

// Run probes both endpoints once a second until ctx ends. It returns immediately for a single node.
func (c *Choice) Run(ctx context.Context) {
	if !c.usable() {
		return
	}
	if ctx == nil {
		ctx = context.Background()
	}
	ticker := time.NewTicker(c.interval)
	defer ticker.Stop()
	for {
		c.read(ctx)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

type reading struct {
	height uint64
	time   int64
}

// Read performs one bounded pair of probes. Run calls it once per interval.
func (c *Choice) Read(ctx context.Context) {
	if !c.usable() {
		return
	}
	c.read(ctx)
}

func (c *Choice) read(ctx context.Context) {
	if ctx == nil {
		ctx = context.Background()
	}
	type result struct {
		index   int
		reading reading
		err     error
	}
	results := make(chan result, 2)
	secondNeedsChain := false
	c.mu.Lock()
	secondNeedsChain = !c.secondChain
	c.mu.Unlock()
	for index, endpoint := range []*url.URL{c.first, c.second} {
		index, endpoint := index, endpoint
		go func() {
			probeCtx, cancel := context.WithTimeout(ctx, c.probeTimeout)
			defer cancel()
			reading, err := probe(probeCtx, endpoint, index == 1 && secondNeedsChain)
			results <- result{index: index, reading: reading, err: err}
		}()
	}
	var readings [2]result
	for range 2 {
		result := <-results
		readings[result.index] = result
	}
	c.apply(readings[0], readings[1])
}

func (c *Choice) apply(first, second struct {
	index   int
	reading reading
	err     error
}) {
	now := c.now()
	behind := int64(0)
	if first.err == nil && second.err == nil {
		behind = second.reading.time - first.reading.time
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.late.Store(behind)
	if c.firstMoved.IsZero() || first.err == nil && first.reading.height > c.firstTop {
		c.firstTop, c.firstMoved = max(c.firstTop, first.reading.height), now
	}
	if !c.openingReadyLocked() {
		// The opening pair decides immediately. A healthy, on-chain second node
		// is safe to use when the first is beyond the normal lateness limit. The
		// regular three-reading transition remains in force after this point.
		if errors.Is(second.err, errWrongChain) {
			c.secondChain = false
			c.setChosenLocked("first", behind)
			close(c.openingDone)
			return
		}
		if first.err != nil || second.err != nil {
			// A timeout or transport error is inconclusive. Keep the opening
			// available for the next pair of readings.
			return
		}
		c.secondChain = true
		c.firstHeight = first.reading.height
		c.secondHeight = second.reading.height
		c.secondSeen = now
		if behind > lateToSecond && second.reading.height >= first.reading.height {
			c.setChosenLocked("second", behind)
		} else {
			c.setChosenLocked("first", behind)
		}
		close(c.openingDone)
		return
	}
	if !c.forcedFirstUntil.IsZero() {
		// The hold prefers a slow first node to a farther one. It ends early when the first
		// node brings no new block at all, whether it stands still or no longer answers.
		if now.Before(c.forcedFirstUntil) && now.Sub(c.firstMoved) < stillWindow {
			c.setChosenLocked("first", behind)
			return
		}
		c.forcedFirstUntil = time.Time{}
	}
	if second.err != nil {
		c.secondChain = false
		c.lateReads = 0
		c.recoverSince = time.Time{}
		if errors.Is(second.err, errWrongChain) || c.chosen.Load() == 0 {
			c.secondFails = 0
			c.setChosenLocked("first", behind)
			return
		}
		c.secondFails++
		if c.secondFails >= 2 {
			c.secondFails = 0
			c.setChosenLocked("first", behind)
		}
		return
	}
	c.secondFails = 0
	if !c.secondChain {
		c.secondChain = true
	}
	if first.err == nil && !c.announced {
		// Said once: without it nobody can see that the second node is within reach before it is needed.
		c.announced = true
		c.logger.Info("node choice ready", slog.Int64("late_seconds", behind))
	}
	if second.reading.height > c.secondHeight {
		c.secondHeight = second.reading.height
		c.secondSeen = now
	}
	if c.secondSeen.IsZero() {
		c.secondSeen = now
	}
	if now.Sub(c.secondSeen) >= stillWindow {
		c.resetSecondLocked()
		c.setChosenLocked("first", behind)
		return
	}
	if first.err != nil {
		// A failed first sample breaks either in-progress transition window.
		c.lateReads = 0
		c.recoverSince = time.Time{}
		return
	}
	if first.reading.height > c.firstHeight {
		c.firstHeight = first.reading.height
	}
	if c.chosen.Load() == 0 {
		c.harmSince = time.Time{}
		c.harmSamples = nil
		c.recoverSince = time.Time{}
		if behind > lateToSecond && second.reading.height >= c.firstHeight {
			c.lateReads++
		} else {
			c.lateReads = 0
		}
		if c.lateReads >= 3 {
			c.setChosenLocked("second", behind)
			c.lateReads = 0
		}
		return
	}
	c.lateReads = 0
	if c.committedHeight != nil && first.err == nil {
		committed := c.committedHeight()
		if first.reading.height > committed && second.reading.height > committed {
			distance := second.reading.height - committed
			c.harmSamples = append(c.harmSamples, committedLagSample{at: now, distance: distance})
			cutoff := now.Add(-30 * time.Second)
			firstSample := 0
			for firstSample < len(c.harmSamples) && c.harmSamples[firstSample].at.Before(cutoff) {
				firstSample++
			}
			c.harmSamples = c.harmSamples[firstSample:]
			var baseline committedLagSample
			found := false
			for _, sample := range c.harmSamples {
				age := now.Sub(sample.at)
				if age >= 15*time.Second && age <= 25*time.Second {
					baseline, found = sample, true
					break
				}
			}
			// Compare against a small historical window. A single lower probe
			// cannot erase evidence that the committed lag is still growing.
			if found && distance > baseline.distance+4 {
				if c.harmSince.IsZero() {
					c.harmSince = baseline.at
				}
			} else if found {
				c.harmSince = time.Time{}
			}
			if !c.harmSince.IsZero() && distance >= committedLagMinimum && now.Sub(c.harmSince) >= 20*time.Second {
				c.forcedFirstUntil = now.Add(5 * time.Minute)
				c.harmSince = time.Time{}
				c.logger.Warn("returning to first node: second node is falling behind committed height", slog.Uint64("second_height", second.reading.height), slog.Uint64("committed_height", committed), slog.Uint64("distance", distance))
				c.setChosenLocked("first", behind)
				return
			}
		} else {
			c.harmSince = time.Time{}
			c.harmSamples = nil
		}
	}
	if behind <= recoverToFirst {
		if c.recoverSince.IsZero() {
			c.recoverSince = now
		}
		if now.Sub(c.recoverSince) >= recoverWindow && first.reading.height >= c.secondHeight {
			c.setChosenLocked("first", behind)
			c.recoverSince = time.Time{}
		}
	} else {
		c.recoverSince = time.Time{}
	}
}

func (c *Choice) openingReadyLocked() bool {
	select {
	case <-c.openingDone:
		return true
	default:
		return false
	}
}

func (c *Choice) resetSecondLocked() {
	c.secondChain = false
	c.secondFails = 0
	c.lateReads = 0
	c.recoverSince = time.Time{}
	c.harmSince = time.Time{}
	c.harmSamples = nil
}

func (c *Choice) setChosenLocked(node string, behind int64) {
	want := int32(1)
	if node == "first" {
		want = 0
	}
	if c.chosen.Load() == want {
		return
	}
	c.chosen.Store(want)
	c.logger.Info("node choice changed", slog.String("node", node), slog.Int64("late_seconds", behind))
}

func probe(ctx context.Context, endpoint *url.URL, needChain bool) (reading, error) {
	client := &http.Client{}
	if needChain {
		body, err := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 1, "method": "eth_chainId", "params": []any{}})
		if err != nil {
			return reading{}, err
		}
		if err := rpcCall(ctx, client, endpoint, body, func(raw json.RawMessage) error {
			var chain string
			if err := json.Unmarshal(raw, &chain); err != nil {
				return err
			}
			id, err := strconv.ParseUint(strings.TrimPrefix(strings.ToLower(chain), "0x"), 16, 64)
			if err != nil || !strings.HasPrefix(strings.ToLower(chain), "0x") {
				return errors.New("invalid chain id")
			}
			if id != 125 {
				return errWrongChain
			}
			return nil
		}); err != nil {
			return reading{}, err
		}
	}
	body, err := json.Marshal(map[string]any{"jsonrpc": "2.0", "id": 2, "method": "eth_getBlockByNumber", "params": []any{"latest", false}})
	if err != nil {
		return reading{}, err
	}
	var block struct {
		Number    string `json:"number"`
		Timestamp string `json:"timestamp"`
	}
	err = rpcCall(ctx, client, endpoint, body, func(raw json.RawMessage) error { return json.Unmarshal(raw, &block) })
	if err != nil {
		return reading{}, err
	}
	height, err := strconv.ParseUint(strings.TrimPrefix(block.Number, "0x"), 16, 64)
	if err != nil {
		return reading{}, err
	}
	stamp, err := strconv.ParseUint(strings.TrimPrefix(block.Timestamp, "0x"), 16, 64)
	if err != nil || stamp > math.MaxInt64 {
		return reading{}, errors.New("invalid block timestamp")
	}
	return reading{height: height, time: int64(stamp)}, nil
}

func rpcCall(ctx context.Context, client *http.Client, endpoint *url.URL, body []byte, decode func(json.RawMessage) error) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint.String(), strings.NewReader(string(body)))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("rpc status %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return err
	}
	var envelope struct {
		Result json.RawMessage `json:"result"`
		Error  json.RawMessage `json:"error"`
	}
	if err := json.Unmarshal(raw, &envelope); err != nil || len(envelope.Error) > 0 && string(envelope.Error) != "null" {
		return errors.New("invalid rpc response")
	}
	if len(envelope.Result) == 0 || string(envelope.Result) == "null" {
		return errors.New("missing rpc result")
	}
	return decode(envelope.Result)
}

// Chosen reports the active node name for a gauge.
func (c *Choice) Chosen() string {
	if c == nil || c.chosen.Load() == 0 {
		return "first"
	}
	return "second"
}

// Late reports the latest lateness in seconds, clamped at zero.
func (c *Choice) Late() int64 {
	if c == nil {
		return 0
	}
	late := c.late.Load()
	if late < 0 {
		return 0
	}
	return late
}
