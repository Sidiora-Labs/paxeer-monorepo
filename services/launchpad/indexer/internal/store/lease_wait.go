package store

import (
	"context"
	"errors"
	"log/slog"
	"strconv"
	"sync"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/db/sqlcdb"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// SetLeaseLogger configures diagnostics before the store is shared.
func (s *Store) SetLeaseLogger(logger *slog.Logger) { s.leaseLogger = logger }

// IsLockTimeout recognizes PostgreSQL lock_not_available even through wrappers.
func IsLockTimeout(err error) bool {
	var pg *pgconn.PgError
	return errors.As(err, &pg) && pg.Code == "55P03"
}

type leasePool interface {
	Acquire(context.Context) (*pgxpool.Conn, error)
}

// Pin the backend so the observer samples the actual waiting session.
func (s *Store) leaseWrite(ctx context.Context, op string, write func(sqlcdb.DBTX) error) error {
	pool, ok := s.db.(leasePool)
	if !ok {
		return write(s.db)
	}
	conn, err := pool.Acquire(ctx)
	if err != nil {
		return err
	}
	defer conn.Release()
	return s.observeLease(ctx, op, conn.Conn().PgConn().PID(), func() error { return write(conn) })
}

func (s *Store) leaseRead(ctx context.Context, tx pgx.Tx, op string, read func() error) error {
	if _, ok := s.db.(leasePool); !ok {
		return read()
	}
	return s.observeLease(ctx, op, tx.Conn().PgConn().PID(), read)
}

var leaseWarnings sync.Map // fixed operation names -> last warning time

func allowLeaseWarning(op string, now time.Time) bool {
	last, loaded := leaseWarnings.LoadOrStore(op, now)
	return !loaded || now.Sub(last.(time.Time)) >= 5*time.Second && leaseWarnings.CompareAndSwap(op, last, now)
}

const leaseBlockersSQL = `SELECT usename,application_name FROM pg_catalog.pg_stat_activity WHERE pid=ANY(pg_catalog.pg_blocking_pids($1))`

// After lock_timeout PostgreSQL has already removed the waiter. Sample
// during the wait, on another connection, with a short independent budget.
func (s *Store) observeLease(ctx context.Context, op string, pid uint32, run func() error) error {
	start := time.Now()
	blockers := make(chan []slog.Attr, 1)
	timer := time.AfterFunc(50*time.Millisecond, func() {
		if !allowLeaseWarning(op, time.Now()) {
			blockers <- nil
			return
		}
		attrs := []slog.Attr{}
		sample, cancel := context.WithTimeout(context.WithoutCancel(ctx), 40*time.Millisecond)
		defer cancel()
		rows, err := s.db.Query(sample, leaseBlockersSQL, pid)
		if err == nil {
			defer rows.Close()
			for rows.Next() {
				var role, app *string
				if rows.Scan(&role, &app) == nil && role != nil && app != nil {
					attrs = append(attrs, slog.Group("blocker_"+strconv.Itoa(len(attrs)+1), "role", *role, "application_name", *app))
				}
			}
		}
		blockers <- attrs
	})
	err := run()
	elapsed := time.Since(start)
	var attrs []slog.Attr
	if timer.Stop() {
		if elapsed < 50*time.Millisecond && !IsLockTimeout(err) || !allowLeaseWarning(op, time.Now()) {
			return err
		}
	} else {
		attrs = <-blockers
		if attrs == nil {
			return err
		}
	}
	attrs = append(attrs, slog.String("operation", op), slog.Float64("wait_ms", float64(elapsed)/float64(time.Millisecond)), slog.Bool("lock_timeout", IsLockTimeout(err)))
	logger := s.leaseLogger
	if logger == nil {
		logger = slog.Default()
	}
	logger.LogAttrs(ctx, slog.LevelWarn, "canonical lease wait", attrs...)
	return err
}
