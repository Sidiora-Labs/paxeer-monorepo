package store

import (
	"context"
	"errors"
	"strconv"
	"time"

	chartcleanup "github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/cleanup"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery/natsdriver"
)

// PublishPendingBatch publishes one ordered outbox window and marks successful
// publications in the same transaction. A failed publication leaves it and all
// later rows pending while earlier rows are marked before the commit.
func (s *ExactStore) PublishPendingBatch(ctx context.Context, publisher *natsdriver.Publisher, subject string, batch int) (bool, error) {
	if s == nil || s.Pool == nil || publisher == nil || subject != "candle.updated.v2" || batch < 1 || batch > 64 {
		return false, errors.New("invalid_candle_relay_batch")
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer func() {
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Second)
		defer cancel()
		chartcleanup.Rollback(cleanup, tx)
	}()
	if _, err = tx.Exec(ctx, "SET LOCAL synchronous_commit = off"); err != nil {
		return false, err
	}
	rows, err := tx.Query(ctx, `SELECT id,chain_id,pool,interval,start,revision::text,payload FROM `+s.Schema+`.chart_outbox WHERE published_at IS NULL ORDER BY id FOR UPDATE SKIP LOCKED LIMIT $1`, batch)
	if err != nil {
		return false, err
	}
	type pending struct {
		id                              int64
		chain, pool, interval, revision string
		start                           int64
		payload                         []byte
	}
	items := make([]pending, 0, batch)
	for rows.Next() {
		var item pending
		if err = rows.Scan(&item.id, &item.chain, &item.pool, &item.interval, &item.start, &item.revision, &item.payload); err != nil {
			rows.Close()
			return false, err
		}
		items = append(items, item)
	}
	if err = rows.Err(); err != nil {
		rows.Close()
		return false, err
	}
	rows.Close()
	if len(items) == 0 {
		return false, nil
	}
	var publishErr error
	for _, item := range items {
		identity := "candle_" + accounting.HashTuple("chart-outbox-v2", item.chain, item.pool, item.interval, strconv.FormatInt(item.start, 10), item.revision)
		if _, publishErr = publisher.Publish(ctx, subject, identity, item.payload); publishErr != nil {
			break
		}
		if tag, markErr := tx.Exec(ctx, `UPDATE `+s.Schema+`.chart_outbox SET published_at=clock_timestamp() WHERE id=$1 AND published_at IS NULL`, item.id); markErr != nil {
			return false, markErr
		} else if tag.RowsAffected() != 1 {
			return false, ErrIntegrity
		}
	}
	if err = tx.Commit(ctx); err != nil {
		return false, err
	}
	if publishErr != nil {
		return true, publishErr
	}
	return true, nil
}
