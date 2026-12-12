package projectionstats

import (
	"context"
	"encoding/json"
	"math/big"
	"strconv"
	"strings"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/candlewire/testfixture"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/jackc/pgx/v5"
)

type swapRow struct {
	pgx.Tx
	f            accounting.FillV1
	topics, data []byte
}

func (r swapRow) QueryRow(context.Context, string, ...any) pgx.Row { return r }
func (r swapRow) Scan(dst ...any) error {
	*dst[0].(*string) = r.f.ActualEmitter
	*dst[1].(*string) = r.f.Position.BlockHash
	*dst[2].(*[]byte) = r.topics
	*dst[3].(*[]byte) = r.data
	return nil
}
func TestSwapMarkChartParity(t *testing.T) {
	records, err := testfixture.Records()
	if err != nil {
		t.Fatal(err)
	}
	var f accounting.FillV1
	for _, f = range records[0].Fills {
	}
	f.Token.Decimals = 6
	supply := big.NewInt(1000000000000000)
	projector := PublicStatsProjector{reads: &ReadService{}}
	series := testfixture.SwapSeries{}
	var previous string
	for i, v := range []struct {
		buy                bool
		token, quote, spot int64
	}{
		{true, 900000000000000, 9000000000, 100000000000000},
		{true, 50000000000000, 10000000000, 400000000000000},
		{false, 900000000000000, 18947368420, 1108033240997},
		{false, 1000000000, 1108, 1108030908301},
	} {
		ts := int64(1700000000 + i*i*10)
		f.BlockTimestampSeconds = strconv.FormatInt(ts, 10)
		f.Position.LogIndex = strconv.Itoa(i)
		f.SourceFillID = accounting.SourceFillIdentity(f.Position, f.Provenance.DeploymentID)
		f.TokenAmountRaw = strconv.FormatInt(v.token, 10)
		f.USDLAmountRaw = strconv.FormatInt(v.quote, 10)
		side, in, out := int64(1), v.quote, v.token
		if !v.buy {
			f.Side = "sell"
			f.FeeDisposition = "retained_token_reserve"
			side, in, out = 0, v.token, v.quote
		}
		f.PaidInputRaw = strconv.FormatInt(in, 10)
		topics, _ := json.Marshal([]string{swapEventTopic, poolTopic(f.PoolAddress), "0x" + strings.Repeat("0", 64)})
		data := make([]byte, 224)
		for j, x := range []int64{side, in, out, 3000, v.spot, ts, 110} {
			big.NewInt(x).FillBytes(data[j*32 : (j+1)*32])
		}
		row := swapRow{f: f, topics: topics, data: data}
		event, err := projector.swapPriceTx(t.Context(), row, f, ts)
		if err != nil {
			t.Fatal(err)
		}
		bar, err := series.Add(f, topics, data, supply.String())
		if err != nil {
			t.Fatal(err)
		}
		price, _ := bar.Close.Render(18)
		if strings.ReplaceAll(price, ".", "") != "0"+strings.Repeat("0", 18-len(event.price.String()))+event.price.String() || bar.CloseSource.Mark.Value != *wadValue(supply, event.price) {
			t.Fatal(i, bar.Close, event.price)
		}
		if bar.Trades == 1 && i > 0 && bar.OpenSource.Mark.Wad != previous {
			t.Fatal("discontinuous")
		}
		previous = event.price.String()
	}
}
