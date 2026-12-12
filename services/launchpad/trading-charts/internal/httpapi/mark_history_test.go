package httpapi

import (
	"encoding/json"
	"fmt"
	"math/big"
	"os"
	"strconv"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/candlewire/testfixture"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/engine"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/mark"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
)

func TestMarkHistoryWithoutArchiveNode(t *testing.T) {
	records, err := testfixture.Records()
	if err != nil {
		t.Fatal(err)
	}
	var f accounting.FillV1
	for _, f = range records[0].Fills {
	}
	f.PoolAddress = "0xce20da50f92d21d8bee497910c782e9aa25b6263"
	f.Token = accounting.Asset{Address: "0x0f92fdd087c96dd3413ef98646b94d0d986192fa", Decimals: 6}
	f.Settlement.Address = "0x85fcd13735f4309833a503ee804ea32395851479"
	page := CanonicalCandlePage{Algorithm: engine.SeriesAlgorithm}
	var last *engine.QualifiedCandle
	fills := map[string]accounting.FillV1{}
	for i, w := range []int64{1000000000000, 1200000000000, 3400000000000, 2600000000000, 5100000000000, 7200000000000, 5900000000000, 4500000000000, 5200000000000, 8700000000000, 9100000000000, 7400000000000, 8800000000000, 11000000000000, 10098226981692} {
		ts := int64(1791849600 + 300*i)
		f.Position.Height = strconv.Itoa(33963735 + i)
		f.Position.TransactionHash = fmt.Sprintf("0x%064x", i+1)
		f.Position.BlockHash = fmt.Sprintf("0x%064x", 100+i)
		f.SourceFillID = accounting.SourceFillIdentity(f.Position, f.Provenance.DeploymentID)
		f.BlockTimestampSeconds = fmt.Sprint(ts)
		fills[f.SourceFillID] = f
		pt, _ := mark.New(big.NewInt(w), "1000000000000000")
		bar, err := engine.FoldMark(last, f, "1m", false, pt)
		if err != nil {
			t.Fatal(err)
		}
		last = &bar
		series, err := engine.DescribeSeries(bar, engine.SeriesCheckpoint{Height: 33963749, Timestamp: 1791875550}, time.Unix(1791875550, 0))
		if err != nil {
			t.Fatal(err)
		}
		series.DisplayRevision = uint64(i + 1)
		item, err := engine.CanonicalCandle(series, fills)
		if err != nil {
			t.Fatal(err)
		}
		page.Items = append(page.Items, item.Candle)
	}
	body, err := valuationHistory(t.Context(), page, nil, modeTotalSupplyValuation)
	if err != nil {
		t.Fatal(err)
	}
	var v struct {
		C []float64
		O []float64
	}
	if json.Unmarshal(body, &v) != nil || len(v.C) != len(page.Items) || v.C[len(v.C)-1] != 10098.226981 {
		t.Fatal(string(body))
	}
	for i := 1; i < len(v.C); i++ {
		if v.O[i] != v.C[i-1] {
			t.Fatal(i)
		}
	}
	if path := os.Getenv("CHART_WIRE_FIXTURE"); path != "" {
		raw, _ := json.Marshal(struct {
			Items   any             `json:"items"`
			History json.RawMessage `json:"history"`
		}{page.Items, body})
		if err = os.WriteFile(path, raw, 0600); err != nil {
			t.Fatal(err)
		}
	}
}
