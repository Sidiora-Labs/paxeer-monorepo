package consumer

import (
	"context"
	"errors"
	"log/slog"
	"maps"
	"math"
	"regexp"
	"slices"
	"sync/atomic"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/consumerhealth"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery/natsdriver"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
)

// MarketReader needs native messages for InProgress and exact-sequence pulls.
// Keep the shared driver's full durable and storage checks at attachment.
type MarketReader struct {
	cfg     natsdriver.ConsumerConfig
	stream  jetstream.Stream
	live    jetstream.Consumer
	logger  *slog.Logger
	nc      *nats.Conn
	retryAt atomic.Pointer[time.Time] // set only after a replay permission denial
}

func (r *MarketReader) ReplayDenied() bool { return r.retryAt.Load() != nil }

func NewMarketReader(ctx context.Context, nc *nats.Conn, cfg natsdriver.ConsumerConfig, logger *slog.Logger) (*MarketReader, error) {
	if cfg.Subject != accounting.MarketSubject {
		return nil, delivery.ErrSchema
	}
	checked, err := natsdriver.NewConsumer(ctx, nc, cfg)
	if err != nil {
		return nil, err
	}
	checked.Close()
	js, err := jetstream.New(nc)
	if err != nil {
		return nil, err
	}
	stream, err := js.Stream(ctx, cfg.Stream)
	if err != nil {
		return nil, err
	}
	live, err := stream.Consumer(ctx, cfg.Durable)
	if err != nil {
		return nil, err
	}
	return &MarketReader{cfg: cfg, stream: stream, live: live, logger: logger, nc: nc}, nil
}

var brokerID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

func (r *MarketReader) message(m jetstream.Msg, name string) (*natsdriver.Message, error) {
	meta, err := m.Metadata()
	if err != nil {
		return nil, err
	}
	id := m.Headers().Get("Nats-Msg-Id")
	if meta.Stream != r.cfg.Stream || meta.Consumer != name || meta.Sequence.Stream == 0 || meta.Sequence.Stream > math.MaxInt64 || m.Subject() != r.cfg.Subject || !brokerID.MatchString(id) || len(m.Data()) == 0 || len(m.Data()) > delivery.MaxEnvelopeBytes {
		return nil, delivery.ErrIntegrity
	}
	return &natsdriver.Message{Subject: m.Subject(), Stream: meta.Stream, Sequence: meta.Sequence.Stream, Deliveries: meta.NumDelivered, EventID: id, Wire: m.Data()}, nil
}

type marketAck struct{ jetstream.Msg }

func (m marketAck) Ack(ctx context.Context) error {
	bounded, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	return m.DoubleAck(bounded)
}

// Keep both a slow transaction and its parked successors leased. The durable's
// MaxAckPending bounds the number of outstanding heartbeats. On shutdown hand
// them straight back so a replacement need not wait an entire AckWait.
func (r *MarketReader) protect(ctx context.Context, m jetstream.Msg) func() {
	stop := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		tick := time.NewTicker(r.cfg.AckWait / 3)
		defer tick.Stop()
		for {
			select {
			case <-stop:
				return
			case <-ctx.Done():
				return
			case <-tick.C:
				if err := m.InProgress(); err != nil {
					r.logger.Warn("chart delivery progress failed", "err", err)
				}
			}
		}
	}()
	return func() { close(stop); <-done }
}

type parked struct {
	msg  jetstream.Msg
	stop func()
	key  string
}

func (c *AccountingConsumer) RunMarket(ctx context.Context, r *MarketReader) error {
	blocked := make(map[string]hole)
	held := make(map[uint64]parked)
	release := func(seq uint64) {
		p := held[seq]
		p.stop()
		delete(held, seq)
		if err := p.msg.Nak(); err != nil {
			r.logger.Warn("chart delivery release failed", "sequence", seq, "err", err)
		}
	}
	defer func() {
		for _, seq := range slices.Sorted(maps.Keys(held)) {
			release(seq)
		}
	}()
	for initial := true; ctx.Err() == nil; initial = false {
		retry := r.retryAt.Load()
		if (initial && retry == nil) || (retry != nil && time.Now().After(*retry)) {
			err := c.Statements.Retry(ctx, r.logger, "accounting_consumer", func() error { return c.recoverDeliveries(ctx, r, blocked) })
			if err != nil {
				return err
			}
		}
		raw, err := r.live.Next(jetstream.FetchMaxWait(r.cfg.FetchWait))
		if errors.Is(err, nats.ErrTimeout) {
			continue
		}
		if err != nil {
			return err
		}
		m, err := r.message(raw, r.cfg.Durable)
		if err != nil {
			return err
		}
		key := consumerhealth.RetryKey(m.Wire)
		prior, known := blocked[key]
		if old, ok := held[m.Sequence]; ok {
			old.stop()
		}
		held[m.Sequence] = parked{raw, r.protect(ctx, raw), key}
		if known && (prior.sequence != m.Sequence || prior.park) {
			continue
		}
		if known && !prior.matches(m) {
			return delivery.ErrIntegrity
		}
		err = c.applyMessage(ctx, r, m, raw)
		// A new conflict ends the runtime. On a replacement, isolate only
		// the identical, already reported refusal if its cause still exists.
		if known && prior.category == "integrity" && err == store.ErrIntegrity {
			prior.park = true
			blocked[key] = prior
			r.logger.Error("chart delivery held", "publication", m.EventID, "sequence", m.Sequence, "class", prior.category)
			continue
		}
		if err == delivery.ErrSequenceAhead {
			if m.Deliveries >= 8 || m.Deliveries >= uint64(r.cfg.MaxDeliver-1) {
				// Keep a gap leased until a predecessor advances this partition.
				continue
			}
			err = raw.NakWithDelay(100 * time.Millisecond)
			held[m.Sequence].stop()
			delete(held, m.Sequence)
			if err != nil {
				return err
			}
			continue
		}
		if err != nil {
			return err
		}
		held[m.Sequence].stop()
		delete(held, m.Sequence)
		if known {
			delete(blocked, key)
		}
		if len(held) > 0 {
			for _, seq := range slices.Sorted(maps.Keys(held)) {
				if held[seq].key == key {
					release(seq)
				}
			}
		}
	}
	return ctx.Err()
}

// A statement retry is part of the same broker delivery. Count and throttle
// it only once, even when cancellation happens after RecordAttempt.
func (c *AccountingConsumer) applyMessage(ctx context.Context, r *MarketReader, m *natsdriver.Message, raw jetstream.Msg) error {
	recorded := false
	return c.Statements.Retry(ctx, r.logger, "accounting_consumer", func() error {
		return c.consume(ctx, m, marketAck{raw}, &recorded)
	})
}
