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
