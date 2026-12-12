package engine

import (
	"math/big"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/mark"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
)

func fixtureFold(c *QualifiedCandle, f accounting.FillV1, interval string, trader bool) (QualifiedCandle, error) {
	pt, _ := mark.New(big.NewInt(100), "1000000000000000")
	copied, err := QualifiedFill(f)
	if err != nil {
		return QualifiedCandle{}, err
	}
	ref := qualifiedSource(f)
	ref.Mark = &pt
	return foldPrice(c, f, copied, interval, trader, ref, Rational{"1", "10000000000000000"})
}

func BenchmarkReprice100k(b *testing.B) {
	fills := make([]accounting.FillV1, 100000)
	points := map[string]mark.Point{}
	for i := range fills {
		f := seriesSource(i, 1700000000+int64(i), "")
		fills[i] = f
		points[f.SourceFillID], _ = mark.New(big.NewInt(10000000000000+int64(i)), "1000000000000000")
	}
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		p, err := projectMarks(fills, 0, 1800000000, SeriesCheckpoint{Height: 200000, Timestamp: 1800000000}, time.Unix(1800000001, 0), points, QualifiedCandle{})
		if err != nil {
			b.Fatal(err)
		}
		b.ReportMetric(float64(len(p.Bars)), "bars")
	}
}
