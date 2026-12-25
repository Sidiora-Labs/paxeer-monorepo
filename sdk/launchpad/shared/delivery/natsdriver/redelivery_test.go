package natsdriver

import (
	"errors"
	"testing"
	"time"

	"github.com/nats-io/nats.go/jetstream"
)

type delayedMessage struct {
	jetstream.Msg
	delay time.Duration
	err   error
}

func (m *delayedMessage) NakWithDelay(delay time.Duration) error {
	m.delay = delay
	return m.err
}

func TestReleasePull(t *testing.T) {
	c := Consumer{config: ConsumerConfig{MaxDeliver: 10}}
	failed := &delayedMessage{err: errors.New("return failed")}
	next, last := &delayedMessage{}, &delayedMessage{}
	pull := []*Message{{msg: failed, Deliveries: 1}, {msg: next, Deliveries: 2}, {msg: last, Deliveries: 9}}
	if err := c.releasePull(pull, time.Second); !errors.Is(err, failed.err) || failed.delay != time.Second || next.delay != time.Second || last.delay != 0 {
		t.Fatalf("return delays %v %v %v, error %v", failed.delay, next.delay, last.delay, err)
	}
}
