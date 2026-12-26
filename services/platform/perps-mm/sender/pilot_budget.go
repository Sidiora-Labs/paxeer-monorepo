package sender

import (
	"context"
	"fmt"
	"net/http"
	"slices"
	"sync"
	"time"
)

// One sampler per signer. Never keep request bodies or count writes as reads.
type pilotTiming struct {
	mu      sync.Mutex
	samples [100]time.Duration
	reads   int
	total   time.Duration
}
type submission struct{}

func (t *pilotTiming) RoundTrip(req *http.Request) (*http.Response, error) {
	start := time.Now()
	resp, err := http.DefaultTransport.RoundTrip(req)
	if req.Context().Value(submission{}) == nil {
		t.record(time.Since(start))
	}
	return resp, err
}

func (t *pilotTiming) record(d time.Duration) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.samples[t.reads%len(t.samples)] = d
	t.reads++
	t.total += d
}

func (t *pilotTiming) totalDuration() time.Duration {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.total
}

func (t *pilotTiming) stats() (int, time.Duration, time.Duration) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.reads == 0 {
		return 0, 300 * time.Millisecond, 300 * time.Millisecond
	}
	v := t.samples
	n := min(len(v), t.reads)
	slices.Sort(v[:n])
	return t.reads, v[(95*n-1)/100], v[(n-1)/2]
}

func (p *pilot) waves(n int) int { return (n + p.cfg.MaxOpen - 1) / p.cfg.MaxOpen }

// Budget the more expensive of refill and renewal. Include a position,
// a nonce poll, all canonical receipts and distinct receipt blocks.
func (p *pilot) budget(read time.Duration) time.Duration {
	n := 2 * p.cfg.Levels
	frame := 3 + p.waves(3) + p.waves(n+3)
	preflight := p.waves(3) + p.waves(n)
	settle := 1 + 2*p.waves(n)
	return min(time.Duration(p.cfg.PriceSeconds)*time.Second, max(4*time.Second,
		time.Duration(frame+preflight+n+settle)*read+1500*time.Millisecond))
}

func (p *pilot) measuredTick(ctx context.Context, last *pilotHead) error {
	if p.writer != nil {
		p.writer.beginStep()
		defer p.writer.endStep()
	}
	p.stepWrites, p.stepWriteTotal, p.stepWriteMax, p.stepPinAgeMS = 0, 0, 0, 0
	p.stepFrame, p.stepChecks, p.stepProbe, p.stepSign, p.stepSend, p.stepSettle = 0, 0, 0, 0, 0, 0
	p.stepLastSend = time.Time{}
	p.stepWriteAtSend = 0
	p.stepSends = 0
	count, read, _ := p.timing.stats()
	readStart := p.timing.totalDuration()
	budget := p.budget(read)
	start := time.Now()
	step, cancel := context.WithTimeout(ctx, budget)
	defer cancel()
	var err error
	if !p.settled() {
		// A busy receipt read can defer settlement. Never start another
		// tick or reissue a placement until the entire suffix is verified.
		w := p.state.Attempts
		start := len(w)
		for start > 0 && w[start-1].Block == 0 {
			start--
		}
		err = p.finishWindow(step, w[start:], false)
	} else {
		err = p.tick(step, last)
	}
	end, _, _ := p.timing.stats()
	readMS := p.timing.totalDuration() - readStart
	stepMS := time.Since(start)
	settle := p.stepSettle
	if !p.stepLastSend.IsZero() {
		settle = time.Since(p.stepLastSend) - (p.stepWriteTotal - p.stepWriteAtSend)
		if settle < 0 {
			settle = 0
		}
	}
	p.stepSettle = settle
	used := p.stepFrame + p.stepChecks + p.stepProbe + p.stepSign + p.stepWriteTotal + p.stepSend + p.stepSettle
	other := stepMS - used
	if other < 0 {
		other = 0
	}
	fmt.Printf("step_ms=%d budget_ms=%d p95_ms=%d reads=%d read_ms=%d write_ms=%d write_max_ms=%d writes=%d pin_age_ms=%d\n", stepMS.Milliseconds(), budget.Milliseconds(), read.Milliseconds(), end-count, readMS.Milliseconds(), p.stepWriteTotal.Milliseconds(), p.stepWriteMax.Milliseconds(), p.stepWrites, p.stepPinAgeMS)
	fmt.Printf("phases frame_ms=%d checks_ms=%d probe_ms=%d sign_ms=%d save_ms=%d send_ms=%d settle_ms=%d other_ms=%d sent=%d\n", p.stepFrame.Milliseconds(), p.stepChecks.Milliseconds(), p.stepProbe.Milliseconds(), p.stepSign.Milliseconds(), p.stepWriteTotal.Milliseconds(), p.stepSend.Milliseconds(), p.stepSettle.Milliseconds(), other.Milliseconds(), p.stepSends)
	return err
}

func (p *pilot) recordPinAge(s bookState) {
	if p.stepPinAgeMS == 0 {
		p.stepPinAgeMS = time.Now().UnixMilli() - int64(s.Head.Timestamp)*1000
	}
}

// A write must fit both freshness clocks. Only settlement can extend
// beyond those clocks. Never start a prefix we expect to time out.
func (p *pilot) fits(ctx context.Context, s bookState, issued, remaining int) bool {
	_, read, typical := p.timing.stats()
	// The watchdog and receipt reserve cover tail reads. Forecast the
	// ordered prefix at typical latency, then re-evaluate after each RPC.
	send := time.Duration(remaining) * typical
	settle := p.receiptReserve(issued+remaining, read)
	deadline, ok := ctx.Deadline()
	now := time.Now()
	return ctx.Err() == nil && s.fresh(p.cfg) &&
		now.Add(send).Before(time.Unix(int64(s.Head.Timestamp)+5, 0)) &&
		now.Add(send).Before(time.UnixMilli(int64(s.Feed.TimestampMs+p.cfg.PriceSeconds*1000))) &&
		(!ok || now.Add(send+settle).Before(deadline))
}

func (p *pilot) receiptReserve(n int, read time.Duration) time.Duration {
	return time.Duration(1+2*p.waves(n))*read + 500*time.Millisecond
}

// Leave the parent deadline intact for the final nonce, receipts and blocks.
func (p *pilot) cancelContext(ctx context.Context, n int) (context.Context, context.CancelFunc) {
	if end, ok := ctx.Deadline(); ok {
		_, read, _ := p.timing.stats()
		return context.WithDeadline(ctx, end.Add(-p.receiptReserve(n, read)))
	}
	return context.WithCancel(ctx)
}
