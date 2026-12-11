package httpapi

import (
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/store"
)

// An indexer reading through a long gap is healthy: lag alone changes the
// status word, never the HTTP code.
func TestStatusLagIsDegradedNot503(t *testing.T) {
	db := deliveryHealthNewDB()
	progress := IngestionProgress{Observed: true, HeadHeight: 100 + 26_212}
	deps := StatusDeps{Store: store.NewFromDBTX(db), ChainID: 125, Mode: StatusCanonical, CanonicalStreamID: "live", Delivery: db, MaxDeliveryLag: time.Minute, StartTime: time.Now(),
		Progress: func() IngestionProgress { return progress }}
	code, body := deliveryHealthGetStatus(t, deps)
	if code != 200 || body["status"] != "degraded" || body["lastProcessedBlock"] != float64(100) || body["headHeight"] != float64(100+26_212) || body["lagBlocks"] != float64(26_212) {
		t.Fatal("lag over the bound", code, body)
	}
	if _, ok := body["unavailableComponents"]; ok {
		t.Fatal("lag reported as an unavailable component", body)
	}
	progress.HeadHeight = 100 + MaxStatusLagBlocks + 1
	code, body = deliveryHealthGetStatus(t, deps)
	if code != 200 || body["status"] != "degraded" || body["lagBlocks"] != float64(MaxStatusLagBlocks+1) {
		t.Fatal("lag just over the bound", code, body)
	}
	progress.HeadHeight = 100 + MaxStatusLagBlocks
	code, body = deliveryHealthGetStatus(t, deps)
	if code != 200 || body["status"] != "ok" || body["lagBlocks"] != float64(MaxStatusLagBlocks) {
		t.Fatal("lag at the bound", code, body)
	}
	progress.HeadHeight = 105
	code, body = deliveryHealthGetStatus(t, deps)
	if code != 200 || body["status"] != "ok" || body["lagBlocks"] != float64(5) {
		t.Fatal("lag under the bound", code, body)
	}
	// A standing instance is reported through its pass count; the document
	// still answers.
	progress = IngestionProgress{Observed: true, HeadHeight: 100 + 26_212, StandingHeightPasses: 10}
	code, body = deliveryHealthGetStatus(t, deps)
	if code != 200 || body["status"] != "degraded" || body["standingHeightPasses"] != float64(10) || body["lagBlocks"] != float64(26_212) {
		t.Fatal("standing instance", code, body)
	}
	// Delivery health keeps its 503 whatever the lag.
	db.state.quarantine = 1
	code, body = deliveryHealthGetStatus(t, deps)
	if code != 503 || body["status"] != "degraded" || body["lagBlocks"] != float64(26_212) {
		t.Fatal("quarantined delivery behind the head", code, body)
	}
	progress.HeadHeight = 105
	code, body = deliveryHealthGetStatus(t, deps)
	if code != 503 || body["status"] != "degraded" {
		t.Fatal("quarantined delivery at the head", code, body)
	}
	db.state.quarantine = 0
	db.state.age = 61
	progress.HeadHeight = 100 + 26_212
	code, body = deliveryHealthGetStatus(t, deps)
	if code != 503 || body["status"] != "degraded" {
		t.Fatal("delivery lag behind the head", code, body)
	}
	db.state.age = 0
	// An unavailable component keeps its 503 whatever the lag.
	db.failures["GetPoolCount"] = true
	code, body = deliveryHealthGetStatus(t, deps)
	if code != 503 || body["status"] != "unavailable" || body["lagBlocks"] != float64(26_212) {
		t.Fatal("unavailable component behind the head", code, body)
	}
	db.failures["GetPoolCount"] = false
	// The legacy cursor is judged the same way.
	legacy := StatusDeps{Store: store.NewFromDBTX(db), ChainID: 125, Mode: StatusLegacy, StartTime: time.Now(),
		Progress: func() IngestionProgress { return IngestionProgress{Observed: true, HeadHeight: 7 + 26_212} }}
	code, body = deliveryHealthGetStatus(t, legacy)
	if code != 200 || body["status"] != "degraded" || body["lastProcessedBlock"] != float64(7) || body["lagBlocks"] != float64(26_212) {
		t.Fatal("legacy lag over the bound", code, body)
	}
	legacy.Progress = func() IngestionProgress { return IngestionProgress{Observed: true, HeadHeight: 8} }
	code, body = deliveryHealthGetStatus(t, legacy)
	if code != 200 || body["status"] != "ok" || body["lagBlocks"] != float64(1) {
		t.Fatal("legacy lag under the bound", code, body)
	}
}
