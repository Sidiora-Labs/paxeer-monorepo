package rig

import (
	"os"
	"slices"
	"sync"
	"testing"
	"time"
)

// Each sample is the difference of two end-to-end durations for the same
// body. Alternate their order. Use open-loop scheduling for fixed rates.
func TestTiming(t *testing.T) {
	if os.Getenv("MEASURE") != "1" {
		t.Skip("set MEASURE=1 to collect latency samples")
	}
	if race {
		t.Fatal("use a production binary for measurements")
	}
	for _, tc := range []struct {
		name     string
		count    int
		interval time.Duration
	}{
		{"ordinary-60", 600, time.Second / 60},
		{"ordinary-300", 3000, time.Second / 300},
		{"first", 100, 550 * time.Millisecond},
		{"later", 300, 100 * time.Millisecond},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := start(t)
			s.archive.reply(50*time.Millisecond, 200, null)
			measure := func(url, body string) time.Duration {
				start := time.Now()
				got, status := s.post(url, body)
				elapsed := time.Since(start)
				if got != null || status != 200 {
					t.Error("wrong response in measurement")
				}
				return elapsed
			}
			measure(s.url, ordinary)
			measure(s.pool.URL, ordinary)
			extra := int64(0)
			want := int64(0)
			switch tc.name {
			case "first":
				want = int64(tc.count)
			case "later":
				measure(s.url, call(receipt, 1, "1"))
				want = 1
				extra = 1
			}
			samples := make([]time.Duration, tc.count)
			var wg sync.WaitGroup
			base := time.Now()
			for i := range samples {
				body := ordinary
				switch tc.name {
				case "first":
					body = call(receipt, i, "1")
				case "later":
					body = call(receipt, 1, "1")
				}
				if tc.name == "first" {
					// Start each pair after the previous pair finishes so a
					// delayed wakeup cannot turn the next lookup into a cap hit.
					if i > 0 {
						wg.Wait()
						time.Sleep(tc.interval)
					}
				} else {
					time.Sleep(time.Until(base.Add(time.Duration(i) * tc.interval)))
				}
				wg.Add(1)
				go func() {
					defer wg.Done()
					if i%2 == 0 {
						samples[i] = measure(s.url, body) - measure(s.pool.URL, body)
					} else {
						direct := measure(s.pool.URL, body)
						samples[i] = measure(s.url, body) - direct
					}
				}()
			}
			wg.Wait()
			elapsed := time.Since(base)
			s.calls(t, 2*int64(tc.count+1)+extra, want)
			slices.Sort(samples)
			ms := func(p int) float64 { return float64(samples[(tc.count*p+99)/100-1]) / 1e6 }
			t.Logf("%s n=%d median=%.3f p95=%.3f p99=%.3f ms archive=%d span=%.3f s", tc.name, tc.count, ms(50), ms(95), ms(99), s.archive.calls.Load(), elapsed.Seconds())
		})
	}
}
