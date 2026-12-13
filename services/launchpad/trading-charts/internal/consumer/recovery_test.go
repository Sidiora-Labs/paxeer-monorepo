package consumer

import (
	"context"
	"errors"
	"log/slog"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery/natsdriver"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
)

func TestParkAndReplayIdentity(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 12*time.Second)
	defer cancel()
	nc := newFaultBroker(t).start()
	publisher, _ := faultProvision(t, ctx, nc, accounting.MarketSubject, "held")
	cfg := natsdriver.ConsumerConfig{Stream: "CHART_FAULTS", Durable: "held", Subject: accounting.MarketSubject, Batch: 64, MaxAckPending: 64, MaxWaiting: 1, MaxDeliver: 10, FetchWait: 200 * time.Millisecond, AckWait: time.Second}
	r, err := NewMarketReader(ctx, nc, cfg, slog.Default())
	if err != nil {
		t.Fatal(err)
	}
	wire := []byte("retained")
	if _, err = publisher.Publish(ctx, cfg.Subject, "publication", wire); err != nil {
		t.Fatal(err)
	}
	raw, err := r.live.Next(jetstream.FetchMaxWait(cfg.FetchWait))
	if err != nil {
		t.Fatal(err)
	}
	stop := r.protect(ctx, raw)
	defer stop()
	m, err := r.message(raw, cfg.Durable)
	if err != nil {
		t.Fatal(err)
	}
	h := hole{sequence: m.Sequence, id: m.EventID, digest: delivery.Hash(wire)}
	if !h.matches(m) {
		t.Fatal("identity mismatch")
	}
	for _, wrong := range []hole{{sequence: h.sequence + 1, id: h.id, digest: h.digest}, {sequence: h.sequence, id: "other", digest: h.digest}, {sequence: h.sequence, id: h.id, digest: delivery.Hash(nil)}} {
		if wrong.matches(m) {
			t.Fatal("accepted incorrect retained message")
		}
	}
	if _, err = r.message(raw, "other"); !errors.Is(err, delivery.ErrIntegrity) {
		t.Fatal(err)
	}
	time.Sleep(1300 * time.Millisecond)
	if _, err = r.live.Next(jetstream.FetchMaxWait(cfg.FetchWait)); !errors.Is(err, nats.ErrTimeout) {
		t.Fatal("delivery escaped hold", err)
	}
	h.digest = delivery.Hash(nil)
	if err = (&AccountingConsumer{}).replay(ctx, r, h); !errors.Is(err, delivery.ErrIntegrity) {
		t.Fatal("replay did not reject mismatched digest", err)
	}
	info, err := r.stream.Info(ctx)
	if err != nil || info.State.Consumers != 1 {
		t.Fatal("temporary consumer leaked", err)
	}
	if err = (marketAck{raw}).Ack(ctx); err != nil {
		t.Fatal(err)
	}
}
