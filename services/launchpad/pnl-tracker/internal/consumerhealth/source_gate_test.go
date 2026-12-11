package consumerhealth

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/canonicalsource"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/telemetry"
)

func sourceReading(state canonicalsource.State, typed, head int64) canonicalsource.Freshness {
	lag := head - typed
	if lag < 0 {
		lag = 0
	}
	return canonicalsource.Freshness{TypedHeight: typed, HeadHeight: head, LagBlocks: lag, LeaseAlive: state != canonicalsource.StateUnavailable, State: state}
}

func sourceLogs(t *testing.T, output *bytes.Buffer, message string) []map[string]any {
	t.Helper()
	var entries []map[string]any
	for _, line := range strings.Split(strings.TrimSpace(output.String()), "\n") {
		if line == "" {
			continue
		}
		var entry map[string]any
		if err := json.Unmarshal([]byte(line), &entry); err != nil {
			t.Fatal(err)
		}
		if entry["msg"] == message {
			entries = append(entries, entry)
		}
	}
	return entries
}

func TestSourceGateReadinessReportsLag(t *testing.T) {
	state, now, _ := healthState()
	ctx := context.Background()
	if err := state.Check(ctx); err != nil {
		t.Fatalf("no source reading yet: %v", err)
	}
	state.RecordSource(sourceReading(canonicalsource.StateCurrent, 100, 102))
	if err := state.Check(ctx); err != nil {
		t.Fatalf("current source: %v", err)
	}
	for _, tc := range []struct {
		reading canonicalsource.Freshness
		want    []string
	}{
		{sourceReading(canonicalsource.StateBehind, 100, 2100), []string{"state=behind", "lag_blocks=2000", "typed_height=100", "head_height=2100"}},
		{sourceReading(canonicalsource.StateUnavailable, 100, 101), []string{"state=unavailable", "lag_blocks=1", "lease_alive=false"}},
	} {
		*now = now.Add(time.Second)
		state.RecordSource(tc.reading)
		err := state.Check(ctx)
		if !errors.Is(err, ErrSourceNotCurrent) {
			t.Fatalf("%s source: readiness = %v", tc.reading.State, err)
		}
		for _, want := range tc.want {
			if !strings.Contains(err.Error(), want) {
				t.Fatalf("readiness %q lacks %q", err, want)
			}
		}
	}
	state.RecordSource(sourceReading(canonicalsource.StateCurrent, 2100, 2100))
	if err := state.Check(ctx); err != nil {
		t.Fatalf("recovered source: %v", err)
	}
	if got := state.Snapshot(); got.ConsecutiveFailures != 0 || !got.LastError.IsZero() {
		t.Fatalf("a source reading is not a delivery failure: %+v", got)
	}
}

func TestSourceGateSaysWhyOncePerMinuteWithHeartbeat(t *testing.T) {
	state, now, output := healthState()
	behind := sourceReading(canonicalsource.StateBehind, 10, 5000)
	for range 30 {
		state.RecordSource(behind)
		*now = now.Add(time.Second)
	}
	if got := len(sourceLogs(t, output, SourceStoppedMessage)); got != 1 {
		t.Fatalf("stop reason logged %d times in 30s, want 1: %s", got, output)
	}
	for range 31 {
		state.RecordSource(behind)
		*now = now.Add(time.Second)
	}
	stops := sourceLogs(t, output, SourceStoppedMessage)
	if len(stops) != 2 {
		t.Fatalf("stop reason logged %d times in 61s, want 2: %s", len(stops), output)
	}
	for key, want := range map[string]any{"consumer": "accounting_consumer", "state": "behind", "typed_height": float64(10), "head_height": float64(5000), "lag_blocks": float64(4990), "lease_alive": true, "level": "WARN"} {
		if stops[0][key] != want {
			t.Fatalf("stop log %s = %v, want %v: %v", key, stops[0][key], want, stops[0])
		}
	}
	heartbeats := sourceLogs(t, output, SourceHeartbeatMessage)
	if len(heartbeats) != 1 || heartbeats[0]["level"] != "INFO" || heartbeats[0]["lag_blocks"] != float64(4990) || heartbeats[0]["state"] != "behind" {
		t.Fatalf("heartbeat in the first 5 minutes = %v", heartbeats)
	}
	for range 5 * 60 {
		state.RecordSource(sourceReading(canonicalsource.StateCurrent, 5000, 5001))
		*now = now.Add(time.Second)
	}
	heartbeats = sourceLogs(t, output, SourceHeartbeatMessage)
	if len(heartbeats) != 2 || heartbeats[1]["state"] != "current" || heartbeats[1]["typed_height"] != float64(5000) || heartbeats[1]["lag_blocks"] != float64(1) {
		t.Fatalf("heartbeats after 5 more minutes = %v", heartbeats)
	}
	if got := len(sourceLogs(t, output, SourceStoppedMessage)); got != 2 {
		t.Fatalf("a current source logged a stop: %s", output)
	}
}

func TestSourceGateMetricsCarryTheReading(t *testing.T) {
	state, _, _ := healthState()
	quiet, _, _ := healthState()
	quiet.name = "quiet_consumer"
	base, err := telemetry.New("pnld", "qualification", "zone-a")
	if err != nil {
		t.Fatal(err)
	}
	handler := Metrics(base, "pnld", "qualification", "zone-a", quiet, state)
	scrape := func() string {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/metrics", nil))
		return response.Body.String()
	}
	if body := scrape(); strings.Contains(body, "canonical_source_") {
		t.Fatalf("gauges before any reading: %s", body)
	}
	state.RecordSource(sourceReading(canonicalsource.StateBehind, 700, 2200))
	body := scrape()
	labels := `service="pnld",environment="qualification",zone="zone-a",consumer="accounting_consumer"`
	for _, line := range []string{
		"canonical_source_typed_height{" + labels + "} 700\n",
		"canonical_source_head_distance_blocks{" + labels + "} 1500\n",
		"canonical_source_state{" + labels + `,state="current"} 0` + "\n",
		"canonical_source_state{" + labels + `,state="behind"} 1` + "\n",
		"canonical_source_state{" + labels + `,state="unavailable"} 0` + "\n",
	} {
		if !strings.Contains(body, line) {
			t.Fatalf("missing %q: %s", line, body)
		}
	}
	if strings.Contains(body, `consumer="quiet_consumer"} 700`) || strings.Contains(body, `canonical_source_typed_height{service="pnld",environment="qualification",zone="zone-a",consumer="quiet_consumer"}`) {
		t.Fatalf("a consumer without a reading exports source gauges: %s", body)
	}
}

func TestLiveConsumerHealthClearsWithoutEnrolmentState(t *testing.T) {
	state, now, output := healthState()
	ctx := context.Background()
	state.Record(ErrNoProgress, SourceUnavailableClass, "125:wallet")
	*now = now.Add(2 * time.Minute)
	if err := state.Check(ctx); !errors.Is(err, ErrNoProgress) {
		t.Fatalf("failed consumer: %v", err)
	}
	state.Idle()
	if err := state.Check(ctx); err != nil {
		t.Fatalf("idle consumer stays failed: %v", err)
	}
	got := state.Snapshot()
	if got.ConsecutiveFailures != 0 || got.RetryPartitions != 0 || !got.LastSuccess.IsZero() || got.LastError.IsZero() {
		t.Fatalf("idle snapshot = %+v", got)
	}
	if !strings.Contains(output.String(), `"ready":true`) {
		t.Fatalf("readiness recovery not logged: %s", output)
	}
	var nilState *State
	nilState.Idle()
	nilState.RecordSource(sourceReading(canonicalsource.StateCurrent, 1, 1))
}
