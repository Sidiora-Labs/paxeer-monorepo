package consumer

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/consumerhealth"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery/natsdriver"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
)

type hole struct {
	sequence             uint64
	id, digest, category string
	exhausted, park      bool
}

func (h hole) matches(m *natsdriver.Message) bool {
	return m.Sequence == h.sequence && m.EventID == h.id && delivery.Hash(m.Wire) == h.digest
}

// Page in stream order without retaining a database connection during replay.
func (c *AccountingConsumer) recoverDeliveries(ctx context.Context, r *MarketReader, blocked map[string]hole) error {
	// A denied publish has no JetStream reply. Interrupt the retained read
	// immediately and stop the whole scan: the ACL covers every sequence.
	ctx, cancelRead := context.WithCancelCause(ctx)
	defer cancelRead(nil)
	previous := r.nc.ErrorHandler()
	defer r.nc.SetErrorHandler(previous)
	r.nc.SetErrorHandler(func(nc *nats.Conn, sub *nats.Subscription, err error) {
		if errors.Is(err, nats.ErrPermissionViolation) && strings.Contains(err.Error(), `"$JS.API.STREAM.MSG.GET.`+r.cfg.Stream+`"`) {
			cancelRead(err)
		}
		if previous != nil {
			previous(nc, sub, err)
		}
	})
	cfg := c.config
	schema := cfg.Exact.Schema
	var after uint64
	for {
		rows, err := cfg.Exact.Pool.Query(ctx, `SELECT source_sequence,publication_id,wire_digest,last_category,attempt_count >= $3,
 EXISTS(SELECT FROM `+schema+`.delivery_ordered_quarantine q WHERE q.consumer_id=a.consumer_id AND q.projection_generation=a.generation AND (q.publication_id=a.publication_id OR q.envelope_hash=a.wire_digest))
 OR EXISTS(SELECT FROM `+schema+`.delivery_quarantine q WHERE q.consumer_id=a.consumer_id AND q.projection_generation=a.generation AND q.envelope_hash=a.wire_digest)
 FROM `+schema+`.chart_delivery_attempts a WHERE consumer_id=$1 AND generation=$2 AND NOT resolved
 AND (attempt_count >= $3 OR last_category IN ('integrity','inner_schema','authority','identity_conflict','partition_binding'))
 AND source_sequence>$4 ORDER BY source_sequence LIMIT 64`, cfg.ConsumerID, cfg.Generation, r.cfg.MaxDeliver, after)
		if err != nil {
			return err
		}
		var page []hole
		for rows.Next() {
			var h hole
			if err := rows.Scan(&h.sequence, &h.id, &h.digest, &h.category, &h.exhausted, &h.park); err != nil {
				rows.Close()
				return err
			}
			page = append(page, h)
		}
		if err := rows.Err(); err != nil {
			return err
		}
		for _, h := range page {
			after = h.sequence
			bounded, cancel := context.WithTimeout(ctx, 5*time.Second)
			raw, err := r.stream.GetMsg(bounded, h.sequence)
			cancel()
			if cause := context.Cause(ctx); errors.Is(cause, nats.ErrPermissionViolation) {
				retry := time.Now().Add(30 * time.Second)
				r.retryAt.Store(&retry)
				r.logger.Error("chart replay refused", "sequence", h.sequence, "publication", h.id, "err", cause)
				return nil
			}
			if err == nil && (raw.Sequence != h.sequence || raw.Subject != r.cfg.Subject || raw.Header.Get("Nats-Msg-Id") != h.id || delivery.Hash(raw.Data) != h.digest) {
				err = delivery.ErrIntegrity
			}
			if err != nil {
				r.logger.Error("chart retained delivery unavailable", "publication", h.id, "sequence", h.sequence, "err", err)
				continue
			}
			key := consumerhealth.RetryKey(raw.Data)
			if _, exists := blocked[key]; exists {
				continue
			}
			if h.exhausted && !h.park {
				err = c.replay(ctx, r, h)
				if err == nil {
					continue
				}
				if errors.Is(err, store.ErrIntegrity) || errors.Is(err, delivery.ErrIntegrity) {
					return err
				}
				var integrity *delivery.IntegrityFailure
				if errors.As(err, &integrity) {
					return err
				}
				r.logger.Error("chart replay failed", "publication", h.id, "sequence", h.sequence, "err", err)
				h.park = true
			}
			blocked[key] = h
		}
		if len(page) < 64 {
			r.retryAt.Store(nil)
			return nil
		}
	}
}

func (c *AccountingConsumer) replay(ctx context.Context, r *MarketReader, h hole) error {
	bounded, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	reader, err := r.stream.CreateConsumer(bounded, jetstream.ConsumerConfig{
		// NATS wildcards match whole tokens. Reserve one exact ephemeral name.
		Name:          "charts_market_replay_1",
		DeliverPolicy: jetstream.DeliverByStartSequencePolicy, OptStartSeq: h.sequence,
		FilterSubject: r.cfg.Subject, AckPolicy: jetstream.AckExplicitPolicy, AckWait: 30 * time.Second,
		MaxAckPending: 1, MaxDeliver: 1, MaxWaiting: 1, MaxRequestBatch: 1, MaxRequestExpires: 2 * time.Second,
		InactiveThreshold: time.Minute,
	})
	if err != nil {
		return err
	}
	name := reader.CachedInfo().Name
	defer func() {
		cleanup, stop := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
		defer stop()
		if err := r.stream.DeleteConsumer(cleanup, name); err != nil {
			r.logger.Error("chart replay cleanup failed", "consumer", name, "err", err)
		}
	}()
	raw, err := reader.Next(jetstream.FetchMaxWait(2 * time.Second))
	if err != nil {
		return err
	}
	m, err := r.message(raw, name)
	if err != nil {
		return err
	}
	// DeliverByStartSequence can skip a message removed between GET and NEXT.
	if !h.matches(m) {
		return delivery.ErrIntegrity
	}
	return c.applyMessage(bounded, r, m, raw)
}
