package httpapi

import (
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/store"
)

func TestStatusReportsHeadAndLag(t *testing.T) {
	db := deliveryHealthNewDB()
	progress := IngestionProgress{Observed: true, HeadHeight: 700, StandingHeightPasses: 3, HistoricalPaused: true}
	deps := StatusDeps{Store: store.NewFromDBTX(db), ChainID: 125, Mode: StatusCanonical, CanonicalStreamID: "live", Delivery: db, MaxDeliveryLag: time.Minute, StartTime: time.Now(),
		Progress: func() IngestionProgress { return progress }}
	code, body := deliveryHealthGetStatus(t, deps)
	if code != 200 || body["status"] != "ok" || body["lastProcessedBlock"] != float64(100) || body["headHeight"] != float64(700) || body["lagBlocks"] != float64(MaxStatusLagBlocks) || body["standingHeightPasses"] != float64(3) || body["historicalPaused"] != true {
		t.Fatal("lag at the budget", code, body)
	}
	progress.HeadHeight, progress.HistoricalPaused = 701, false
	code, body = deliveryHealthGetStatus(t, deps)
	if code != 200 || body["status"] != "degraded" || body["headHeight"] != float64(701) || body["lagBlocks"] != float64(601) || body["historicalPaused"] != false {
		t.Fatal("lag over the budget", code, body)
	}
	// A head observed before the watermark advanced past it is no lag.
	progress.HeadHeight = 90
	code, body = deliveryHealthGetStatus(t, deps)
	if code != 200 || body["status"] != "ok" || body["lagBlocks"] != float64(0) {
		t.Fatal("stale head", code, body)
	}
	// Lag never hides an unavailable component.
	progress.HeadHeight = 10_000
	db.failures["FROM indexer.indexer_ingest_watermarks"] = true
	code, body = deliveryHealthGetStatus(t, deps)
	if code != 503 || body["status"] != "unavailable" || body["headHeight"] != float64(10_000) || body["lagBlocks"] != nil {
		t.Fatal("unavailable watermark", code, body)
	}
	db.failures["FROM indexer.indexer_ingest_watermarks"] = false
	// Without an observed head the fields are present and empty.
	progress = IngestionProgress{StandingHeightPasses: 12}
	code, body = deliveryHealthGetStatus(t, deps)
	if code != 200 || body["status"] != "ok" || body["headHeight"] != nil || body["lagBlocks"] != nil || body["standingHeightPasses"] != float64(12) || body["historicalPaused"] != false {
		t.Fatal("unobserved head", code, body)
	}
	deps.Progress = nil
	code, body = deliveryHealthGetStatus(t, deps)
	for _, field := range []string{"headHeight", "lagBlocks", "standingHeightPasses", "historicalPaused"} {
		if value, ok := body[field]; !ok || value != nil {
			t.Fatal("progress unavailable", field, code, body)
		}
	}
	if code != 200 || body["status"] != "ok" {
		t.Fatal("progress unavailable", code, body)
	}
	// The legacy cursor is measured the same way.
	legacy := StatusDeps{Store: store.NewFromDBTX(db), ChainID: 125, Mode: StatusLegacy, StartTime: time.Now(),
		Progress: func() IngestionProgress { return IngestionProgress{Observed: true, HeadHeight: 608} }}
	code, body = deliveryHealthGetStatus(t, legacy)
	if code != 200 || body["status"] != "degraded" || body["lastProcessedBlock"] != float64(7) || body["lagBlocks"] != float64(601) {
		t.Fatal("legacy lag", code, body)
	}
}
