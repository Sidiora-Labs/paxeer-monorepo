package engine

import (
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/mark"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
)

// FoldMark takes the last actual bucket (including across gaps). The partition
// cursor serializes live fills. Replay sorts by chain position before folding.
func FoldMark(last *QualifiedCandle, source accounting.FillV1, interval string, trader bool, point mark.Point) (QualifiedCandle, error) {
	f, err := QualifiedFill(source)
	if err != nil {
		return QualifiedCandle{}, err
	}
	return foldMark(last, source, f, interval, trader, point)
}
func foldMark(last *QualifiedCandle, source accounting.FillV1, f Fill, interval string, trader bool, point mark.Point) (QualifiedCandle, error) {
	price, err := point.Price()
	if err != nil {
		return QualifiedCandle{}, err
	}
	p := Rational{price.Num().String(), price.Denom().String()}
	start, err := BucketStart(f.BlockTimestamp, interval)
	if err != nil {
		return QualifiedCandle{}, err
	}
	var old *QualifiedCandle
	if last != nil {
		if last.CloseSource.Mark == nil || last.CloseSource.Mark.Supply != point.Supply || last.PoolAddress != f.PoolAddress || last.Token != source.Token || last.Settlement != source.Settlement || last.Start > start || last.Interval != interval || last.LastPosition.Compare(f.Position) >= 0 || !equalOrder(last.CloseSource.Position, last.LastPosition) {
			return QualifiedCandle{}, ErrInvalidFill
		}
		if last.Start == start {
			old = last
		}
	}
	incoming := qualifiedSource(source)
	incoming.Mark = &point
	out, err := foldPrice(old, source, f, interval, trader, incoming, p)
	if err != nil || old != nil || last == nil {
		return out, err
	}
	first := source.Position
	out.FirstFill = &first
	out.Open, out.OpenSource = last.Close, last.CloseSource
	if cmp, e := out.Open.Compare(p); e != nil {
		return out, e
	} else {
		if cmp >= 0 {
			out.High, out.HighSource = out.Open, out.OpenSource
		}
		if cmp <= 0 {
			out.Low, out.LowSource = out.Open, out.OpenSource
		}
	}
	return out, nil
}
func (c QualifiedCandle) first() accounting.SourcePosition {
	if c.FirstFill != nil {
		return *c.FirstFill
	}
	return c.OpenSource.Position
}
