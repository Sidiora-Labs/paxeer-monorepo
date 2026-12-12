package natsdriver

import (
	"context"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"testing"
	"time"
)

type livePull struct {
	jetstream.Consumer
	size int
}
type oneEvent chan jetstream.Msg

func (b oneEvent) Messages() <-chan jetstream.Msg { return b }
func (b oneEvent) Error() error                   { return nil }

type marketEvent struct {
	jetstream.Msg
	subject string
}

func (m marketEvent) Subject() string    { return m.subject }
func (marketEvent) Data() []byte         { return []byte("event") }
func (marketEvent) Headers() nats.Header { return nats.Header{"Nats-Msg-Id": {"id"}} }
func (marketEvent) Metadata() (*jetstream.MsgMetadata, error) {
	return &jetstream.MsgMetadata{Stream: "live", Sequence: jetstream.SequencePair{Stream: 1}}, nil
}
func (p *livePull) Fetch(n int, _ ...jetstream.FetchOpt) (jetstream.MessageBatch, error) {
	p.size = n
	ch := make(oneEvent, 1)
	ch <- marketEvent{subject: "accounting.market.v1"}
	close(ch)
	return ch, nil
}
func TestLivePullReturnsFirstEvent(t *testing.T) {
	p := new(livePull)
	ctx := context.Background()
	c := Consumer{ctx: ctx, consumer: p, fetch: make(chan struct{}, 1), config: ConsumerConfig{Stream: "live", Subject: "accounting.market.v1", Batch: 16, FetchWait: time.Second}}
	messages, err := c.Fetch(ctx)
	if err != nil || len(messages) != 1 || p.size != 1 {
		t.Fatalf("size %d messages %d error %v", p.size, len(messages), err)
	}
}

func TestLivePullDrainsBacklogOnAttach(t *testing.T) {
	nc, js := realBroker(t)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	cfg := ConsumerConfig{Stream: "MARKET", Durable: "stats", Subject: "accounting.market.v1", Batch: 4, MaxAckPending: 4, MaxWaiting: 1, MaxDeliver: 3, FetchWait: time.Second, AckWait: 2 * time.Second}
	if _, err := js.CreateStream(ctx, jetstream.StreamConfig{Name: cfg.Stream, Subjects: []string{cfg.Subject}, Storage: jetstream.FileStorage}); err != nil {
		t.Fatal(err)
	}
	settings, err := cfg.BrokerConsumerConfig()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := js.CreateConsumer(ctx, cfg.Stream, settings); err != nil {
		t.Fatal(err)
	}
	pub, err := NewPublisher(nc, cfg.Stream)
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"first", "second"} {
		if _, err := pub.Publish(ctx, cfg.Subject, id, []byte(id)); err != nil {
			t.Fatal(err)
		}
	}
	c, err := NewConsumer(ctx, nc, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	batch, err := c.Fetch(ctx)
	if err != nil || len(batch) != 2 || batch[0].Sequence != 1 || batch[1].Sequence != 2 {
		t.Fatalf("first pull returned %d messages, err %v", len(batch), err)
	}
}

type delayedPull struct{ jetstream.Consumer }

func (delayedPull) Fetch(_ int, _ ...jetstream.FetchOpt) (jetstream.MessageBatch, error) {
	ch := make(oneEvent, 1)
	// The server accepted the event before expiry, but its reply spent
	// longer in transit than the remaining pull window.
	time.AfterFunc(30*time.Millisecond, func() {
		ch <- marketEvent{subject: "accounting.market.v1"}
		close(ch)
	})
	return ch, nil
}

func TestLivePullKeepsReplyInFlightAtExpiry(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	c := Consumer{ctx: ctx, consumer: delayedPull{}, fetch: make(chan struct{}, 1), config: ConsumerConfig{Stream: "live", Subject: "accounting.market.v1", Batch: 16, FetchWait: 10 * time.Millisecond}}
	messages, err := c.Fetch(ctx)
	if err != nil || len(messages) != 1 || messages[0].Sequence != 1 {
		t.Fatalf("in-flight delivery lost: messages=%d err=%v", len(messages), err)
	}
}
