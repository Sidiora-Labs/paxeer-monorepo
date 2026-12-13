package engine

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"strconv"
	"strings"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/mark"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/jackc/pgx/v5"
)

// ProcessExactFill is intentionally separate from the legacy spot-price API.
// It performs no network publication; a durable relay consumes chart_outbox.
func ProcessExactFill(ctx context.Context, st *store.ExactStore, f Fill, ownerEpoch int64) error {
	if _, e := f.Price(); e != nil {
		return e
	}
	if f.EmittingContract == "" || f.CodeEpoch == "" || f.PoolAddress == "" || f.TransactionHash == "" {
		return ErrInvalidFill
	}
	f.EmittingContract = strings.ToLower(f.EmittingContract)
	f.PoolAddress = strings.ToLower(f.PoolAddress)
	f.TransactionHash = strings.ToLower(f.TransactionHash)
	f.Sender = strings.ToLower(f.Sender)
	body, e := json.Marshal(f)
	if e != nil {
		return e
	}
	digest := sha256.Sum256(body)
	return st.Transaction(ctx, store.Claim{ChainID: f.ChainID, Pool: f.PoolAddress, Emitter: f.EmittingContract, CodeEpoch: f.CodeEpoch, TxHash: f.TransactionHash, LogIndex: strconv.FormatUint(f.Position.LogIndex, 10), Epoch: ownerEpoch, Digest: digest[:], Fill: body}, func(tx pgx.Tx, q string) error {
		for _, interval := range ExactIntervals {
			start, e := BucketStart(f.BlockTimestamp, interval)
			if e != nil {
				return e
			}
			var previous []byte
			e = tx.QueryRow(ctx, `SELECT snapshot FROM `+q+`.chart_exact WHERE chain_id=$1 AND pool=$2 AND interval=$3 AND start=$4`, f.ChainID, f.PoolAddress, interval, start).Scan(&previous)
			if e != nil && !errors.Is(e, pgx.ErrNoRows) {
				return e
			}
			old, e := decodeExact(previous)
			if e != nil {
				return e
			}
			newTrader := false
			if f.Sender != "" {
				ct, e := tx.Exec(ctx, `INSERT INTO `+q+`.chart_traders(chain_id,pool,interval,start,actor) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, f.ChainID, f.PoolAddress, interval, start, f.Sender)
				if e != nil {
					return e
				}
				newTrader = ct.RowsAffected() == 1
			}
			next, e := FoldExact(old, f, interval, newTrader)
			if e != nil {
				return e
			}
			snapshot, e := json.Marshal(next)
			if e != nil {
				return e
			}
			_, e = tx.Exec(ctx, `INSERT INTO `+q+`.chart_exact(chain_id,pool,interval,start,snapshot) VALUES($1,$2,$3,$4,$5) ON CONFLICT(chain_id,pool,interval,start) DO UPDATE SET snapshot=EXCLUDED.snapshot`, f.ChainID, f.PoolAddress, interval, start, snapshot)
			if e != nil {
				return e
			}
			_, e = tx.Exec(ctx, `INSERT INTO `+q+`.chart_outbox(chain_id,pool,interval,start,revision,payload) VALUES($1,$2,$3,$4,$5,$6)`, f.ChainID, f.PoolAddress, interval, start, strconv.FormatUint(next.Revision, 10), snapshot)
			if e != nil {
				return e
			}
		}
		return nil
	})
}

func ProcessExactFillTx(ctx context.Context, tx pgx.Tx, st *store.ExactStore, f Fill, ownerEpoch int64) error {
	if _, err := f.Price(); err != nil {
		return err
	}
	if st == nil || tx == nil || f.EmittingContract == "" || f.CodeEpoch == "" || f.PoolAddress == "" || f.TransactionHash == "" {
		return ErrInvalidFill
	}
	f.EmittingContract = strings.ToLower(f.EmittingContract)
	f.PoolAddress = strings.ToLower(f.PoolAddress)
	f.TransactionHash = strings.ToLower(f.TransactionHash)
	f.Sender = strings.ToLower(f.Sender)
	body, err := json.Marshal(f)
	if err != nil {
		return err
	}
	digest := sha256.Sum256(body)
	return st.TransactionTx(ctx, tx, store.Claim{ChainID: f.ChainID, Pool: f.PoolAddress, Emitter: f.EmittingContract, CodeEpoch: f.CodeEpoch, TxHash: f.TransactionHash, LogIndex: strconv.FormatUint(f.Position.LogIndex, 10), Epoch: ownerEpoch, Digest: digest[:], Fill: body}, func(tx pgx.Tx, q string) error {
		for _, interval := range ExactIntervals {
			start, e := BucketStart(f.BlockTimestamp, interval)
			if e != nil {
				return e
			}
			var previous []byte
			e = tx.QueryRow(ctx, `SELECT snapshot FROM `+q+`.chart_exact WHERE chain_id=$1 AND pool=$2 AND interval=$3 AND start=$4`, f.ChainID, f.PoolAddress, interval, start).Scan(&previous)
			if e != nil && !errors.Is(e, pgx.ErrNoRows) {
				return e
			}
			old, e := decodeExact(previous)
			if e != nil {
				return e
			}
			newTrader := false
			if f.Sender != "" {
				ct, e := tx.Exec(ctx, `INSERT INTO `+q+`.chart_traders(chain_id,pool,interval,start,actor) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, f.ChainID, f.PoolAddress, interval, start, f.Sender)
				if e != nil {
					return e
				}
				newTrader = ct.RowsAffected() == 1
			}
			next, e := FoldExact(old, f, interval, newTrader)
			if e != nil {
				return e
			}
			snapshot, e := json.Marshal(next)
			if e != nil {
				return e
			}
			_, e = tx.Exec(ctx, `INSERT INTO `+q+`.chart_exact(chain_id,pool,interval,start,snapshot) VALUES($1,$2,$3,$4,$5) ON CONFLICT(chain_id,pool,interval,start) DO UPDATE SET snapshot=EXCLUDED.snapshot`, f.ChainID, f.PoolAddress, interval, start, snapshot)
			if e != nil {
				return e
			}
			_, e = tx.Exec(ctx, `INSERT INTO `+q+`.chart_outbox(chain_id,pool,interval,start,revision,payload) VALUES($1,$2,$3,$4,$5,$6)`, f.ChainID, f.PoolAddress, interval, start, strconv.FormatUint(next.Revision, 10), snapshot)
			if e != nil {
				return e
			}
		}
		return nil
	})
}

type QualifiedPriceSource struct {
	Mark          *mark.Point               `json:"mark,omitempty"`
	SourceFillID  string                    `json:"sourceFillId"`
	Position      accounting.SourcePosition `json:"position"`
	ActualEmitter string                    `json:"actualEmitter"`
	Provenance    accounting.Provenance     `json:"provenance"`
}
type QualifiedCandle struct {
	ExactCandle
	FirstFill              *accounting.SourcePosition `json:"firstFill,omitempty"`
	Token                  accounting.Asset           `json:"token"`
	Settlement             accounting.Asset           `json:"settlement"`
	OpenSource             QualifiedPriceSource       `json:"openSource"`
	HighSource             QualifiedPriceSource       `json:"highSource"`
	LowSource              QualifiedPriceSource       `json:"lowSource"`
	CloseSource            QualifiedPriceSource       `json:"closeSource"`
	UnknownActorTradeCount uint64                     `json:"unknownActorTradeCount"`
	ActorSemantics         string                     `json:"actorSemantics"`
}

func QualifiedFill(f accounting.FillV1) (Fill, error) {
	if err := accounting.ValidateFillV1(f); err != nil {
		return Fill{}, err
	}
	height, err := strconv.ParseUint(f.Position.Height, 10, 63)
	if err != nil {
		return Fill{}, err
	}
	transactionIndex, err := strconv.ParseUint(f.Position.TransactionIndex, 10, 32)
	if err != nil {
		return Fill{}, err
	}
	logIndex, err := strconv.ParseUint(f.Position.LogIndex, 10, 32)
	if err != nil {
		return Fill{}, err
	}
	timestamp, err := strconv.ParseInt(f.BlockTimestampSeconds, 10, 64)
	if err != nil {
		return Fill{}, err
	}
	sender := ""
	if f.Attribution.Trader != nil {
		sender = *f.Attribution.Trader
	}
	copied := Fill{ChainID: f.Position.ChainID, EmittingContract: f.ActualEmitter, CodeEpoch: f.Provenance.EmitterCodeEpoch, TransactionHash: f.Position.TransactionHash, PoolAddress: f.PoolAddress, Sender: sender, Position: ChainOrder{Height: height, TransactionIndex: transactionIndex, LogIndex: logIndex}, BlockTimestamp: timestamp, TimestampAuthenticated: true, Side: f.Side, TokenAmountRaw: f.TokenAmountRaw, UsdlAmountRaw: f.USDLAmountRaw, PaidInputRaw: f.PaidInputRaw, PricedInputRaw: f.PricedInputRaw, AmmInputAfterFeeRaw: f.AMMInputAfterFeeRaw, FeeRaw: f.FeeRaw, FeeDisposition: f.FeeDisposition, InputDerivationQuality: f.InputDerivationQuality, TokenDecimals: int(f.Token.Decimals), UsdlDecimals: int(f.Settlement.Decimals)}
	if _, err = copied.Price(); err != nil {
		return Fill{}, err
	}
	return copied, nil
}
func qualifiedSource(f accounting.FillV1) QualifiedPriceSource {
	return QualifiedPriceSource{SourceFillID: f.SourceFillID, Position: f.Position, ActualEmitter: f.ActualEmitter, Provenance: f.Provenance}
}
func equalOrder(source accounting.SourcePosition, legacy ChainOrder) bool {
	return source.Height == strconv.FormatUint(legacy.Height, 10) && source.TransactionIndex == strconv.FormatUint(legacy.TransactionIndex, 10) && source.LogIndex == strconv.FormatUint(legacy.LogIndex, 10)
}
func FoldQualified(c *QualifiedCandle, source accounting.FillV1, interval string, newTrader bool) (QualifiedCandle, error) {
	f, err := QualifiedFill(source)
	if err != nil {
		return QualifiedCandle{}, err
	}
	price, err := f.Price()
	if err != nil {
		return QualifiedCandle{}, err
	}
	return foldPrice(c, source, f, interval, newTrader, qualifiedSource(source), price)
}
func foldPrice(c *QualifiedCandle, source accounting.FillV1, f Fill, interval string, newTrader bool, incoming QualifiedPriceSource, price Rational) (QualifiedCandle, error) {
	var old *ExactCandle
	out := QualifiedCandle{Token: source.Token, Settlement: source.Settlement, OpenSource: incoming, HighSource: incoming, LowSource: incoming, CloseSource: incoming}
	if c != nil {
		if c.Token != source.Token || c.Settlement != source.Settlement || !equalOrder(c.first(), c.FirstPosition) || !equalOrder(c.CloseSource.Position, c.LastPosition) {
			return out, ErrInvalidFill
		}
		for _, s := range []QualifiedPriceSource{c.OpenSource, c.HighSource, c.LowSource, c.CloseSource} {
			if accounting.ValidateSourcePosition(s.Position) != nil || s.SourceFillID != accounting.SourceFillIdentity(s.Position, s.Provenance.DeploymentID) {
				return out, ErrInvalidFill
			}
		}
		out = *c
		old = &c.ExactCandle
		order, err := accounting.CompareSourcePosition(source.Position, c.OpenSource.Position)
		if err != nil {
			return out, err
		}
		if order < 0 {
			out.OpenSource = incoming
		}
		order, err = accounting.CompareSourcePosition(source.Position, c.CloseSource.Position)
		if err != nil {
			return out, err
		}
		if order > 0 {
			out.CloseSource = incoming
		}

		compared, err := price.Compare(c.High)
		if err != nil {
			return out, err
		}
		if compared > 0 || (compared == 0 && f.Position.Compare(ChainOrderFromSource(c.HighSource.Position)) < 0) {
			out.HighSource = incoming
		}
		compared, err = price.Compare(c.Low)
		if err != nil {
			return out, err
		}
		if compared < 0 || (compared == 0 && f.Position.Compare(ChainOrderFromSource(c.LowSource.Position)) < 0) {
			out.LowSource = incoming
		}
	}
	next, err := foldExactPrice(old, f, interval, newTrader, price)
	if err != nil {
		return out, err
	}
	out.ExactCandle = next
	out.ActorSemantics = canonicalActorSemantics
	if source.Attribution.Trader == nil {
		if out.UnknownActorTradeCount == ^uint64(0) {
			return out, ErrInvalidFill
		}
		out.UnknownActorTradeCount++
	}
	return out, nil
}
func ApplyQualifiedTx(ctx context.Context, tx pgx.Tx, st *store.ExactStore, source accounting.FillV1, ownerEpoch int64) error {
	return applyQualified(ctx, tx, st, source, ownerEpoch, nil, nil, accounting.PartitionPosition{}, "")
}
func ApplySeriesTx(ctx context.Context, tx pgx.Tx, st *store.ExactStore, source accounting.FillV1, ownerEpoch int64, checkpoint SeriesCheckpoint) error {
	return applyQualified(ctx, tx, st, source, ownerEpoch, &checkpoint, nil, accounting.PartitionPosition{}, "")
}
func ApplySeriesStreamTx(ctx context.Context, tx pgx.Tx, st *store.ExactStore, source accounting.FillV1, ownerEpoch int64, checkpoint SeriesCheckpoint, writer *delivery.StreamWriter, position accounting.PartitionPosition, sourceStream string) error {
	return applyQualified(ctx, tx, st, source, ownerEpoch, &checkpoint, writer, position, sourceStream)
}
func applyQualified(ctx context.Context, tx pgx.Tx, st *store.ExactStore, source accounting.FillV1, ownerEpoch int64, checkpoint *SeriesCheckpoint, writer *delivery.StreamWriter, position accounting.PartitionPosition, sourceStream string) error {
	f, err := QualifiedFill(source)
	if err != nil {
		return err
	}
	if tx == nil || st == nil {
		return ErrInvalidFill
	}
	body, err := json.Marshal(source)
	if err != nil {
		return err
	}
	digest := sha256.Sum256(body)
	claim := store.Claim{ChainID: f.ChainID, Pool: f.PoolAddress, Emitter: f.EmittingContract, CodeEpoch: f.CodeEpoch, TxHash: f.TransactionHash, LogIndex: strconv.FormatUint(f.Position.LogIndex, 10), Epoch: ownerEpoch, Digest: digest[:], Fill: body}
	return st.TransactionTx(ctx, tx, claim, func(tx pgx.Tx, q string) error {
		var pt mark.Point
		marked := st.SeriesModel() == mark.Algorithm
		if marked {
			pt, err = mark.Read(ctx, tx, source)
			if err != nil {
				return err
			}
		}
		var displayRevision uint64
		if checkpoint != nil {
			copy := *checkpoint
			if err := ValidateCheckpoint(copy, source); err != nil {
				return err
			}
			displayRevision, copy.HasGaps, err = st.AdvanceSeriesWithGapsTx(ctx, tx, f.PoolAddress, copy.Height, copy.Timestamp, copy.HasGaps)
			if err != nil {
				return err
			}
			checkpoint = &copy
		}
		inputs, err := readBuckets(ctx, tx, q, f, marked)
		if err != nil {
			return err
		}
		candles := make([]pendingCandle, len(ExactIntervals))
		for i, interval := range ExactIntervals {
			previous := inputs[i].snapshot
			var old *QualifiedCandle
			if len(previous) > 0 {
				old = &QualifiedCandle{}
				if err = json.Unmarshal(previous, old); err != nil {
					return err
				}
			}
			newTrader := inputs[i].newTrader
			var next QualifiedCandle
			if marked {
				next, err = foldMark(old, source, f, interval, newTrader, pt)
			} else {
				if old != nil && old.CloseSource.Mark != nil {
					return store.ErrIntegrity
				}
				next, err = FoldQualified(old, source, interval, newTrader)
			}
			if err != nil {
				return err
			}
			c := &candles[i]
			c.QualifiedCandle = next
			if checkpoint == nil {
				c.snapshot, err = json.Marshal(next)
			} else {
				c.SeriesCandle, err = DescribeSeries(next, *checkpoint, timeNowUTC())
				if err != nil {
					return err
				}
				c.DisplayRevision = displayRevision
				c.snapshot, err = json.Marshal(c.SeriesCandle)
			}
			if err != nil {
				return err
			}
		}
		return writeCandles(ctx, tx, st, source, writer, position, sourceStream, candles)
	})
}

type bucketInput struct {
	snapshot  []byte
	newTrader bool
}

// The pool fence is held. Use an index probe per bucket, including the
// preceding bucket for marks, and let the trader uniqueness constraint
// decide which counters advance. Ordinality preserves ExactIntervals order.
func readBuckets(ctx context.Context, tx pgx.Tx, q string, f Fill, marked bool) ([]bucketInput, error) {
	starts := make([]int64, len(ExactIntervals))
	for i, interval := range ExactIntervals {
		start, err := BucketStart(f.BlockTimestamp, interval)
		if err != nil {
			return nil, err
		}
		starts[i] = start
	}
	match := " AND e.start=b.bucket"
	if marked {
		match = " ORDER BY e.start DESC LIMIT 1"
	}
	rows, err := tx.Query(ctx, `WITH buckets AS (
        SELECT * FROM unnest($3::text[], $4::bigint[]) WITH ORDINALITY AS x(span,bucket,ord)
    ), added AS (
        INSERT INTO `+q+`.chart_traders(chain_id,pool,interval,start,actor)
        SELECT $1,$2,span,bucket,$5 FROM buckets WHERE $5::text<>'' ORDER BY ord
        ON CONFLICT DO NOTHING RETURNING interval
    )
    SELECT (SELECT e.snapshot FROM `+q+`.chart_exact e
        WHERE e.chain_id=$1 AND e.pool=$2 AND e.interval=b.span`+match+`),
        EXISTS(SELECT FROM added WHERE added.interval=b.span)
    FROM buckets b ORDER BY b.ord`, f.ChainID, f.PoolAddress, ExactIntervals[:], starts, f.Sender)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (bucketInput, error) {
		var b bucketInput
		err := row.Scan(&b.snapshot, &b.newTrader)
		return b, err
	})
}
