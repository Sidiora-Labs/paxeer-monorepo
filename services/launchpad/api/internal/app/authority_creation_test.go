package app

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/rpc"
)

func TestCreationRefreshSharedAndBounded(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		a, r, head := newAuthorityReadinessState(t)
		var calls atomic.Int32
		a.readHead = func(context.Context) (committedHead, error) { calls.Add(1); return head, nil }
		a.startRefresh(t.Context())
		defer a.Close()
		synctest.Wait()
		created := a.lastEnvelope.Attestation.BlockTime.Unix()
		if created <= 0 || a.requestFee(created) != nil {
			t.Fatal("covered creation requested a refresh")
		}
		ready := a.requestFee(created + 1)
		for range 100 {
			if ready == nil || a.requestFee(created+1) != ready {
				t.Fatal("did not coalesce")
			}
		}
		time.Sleep(499 * time.Millisecond)
		if calls.Load() != 1 {
			t.Fatal("refresh started too early")
		}
		time.Sleep(time.Millisecond)
		synctest.Wait()
		select {
		case <-ready:
		default:
			t.Fatal("reader missed refresh")
		}
		if _, ok := a.poolFeePolicy().FeeBps(created + 1); ok {
			t.Fatal("stale policy accepted")
		}
		time.Sleep(500 * time.Millisecond)
		synctest.Wait()
		r.header.Time++
		head.Hash = r.header.Hash().Hex()
		ready = a.requestFee(created + 1)
		synctest.Wait()
		time.Sleep(500 * time.Millisecond)
		synctest.Wait()
		select {
		case <-ready:
		default:
			t.Fatal("missed second refresh")
		}
		if _, ok := a.poolFeePolicy().FeeBps(created + 1); !ok {
			t.Fatal("newer policy unavailable")
		}
		if a.requestFee(created+1) != nil {
			t.Fatal("redundant refresh")
		}
	})
}

func TestAuthorityBatchFailClosed(t *testing.T) {
	a, _, head := newAuthorityReadinessState(t)
	hash := common.HexToHash(head.Hash)
	var calls int
	r := &authorityReader{batch: func(_ context.Context, batch []rpc.BatchElem) error {
		calls++
		for _, q := range batch[2:] {
			pin := q.Args[len(q.Args)-1].(rpc.BlockNumberOrHash)
			if pin.BlockHash == nil || *pin.BlockHash != hash || !pin.RequireCanonical {
				t.Fatal("read not pinned")
			}
		}
		batch[len(batch)-1].Error = errors.New("read failed")
		return nil
	}}
	if _, err := r.PrepareAttestation(t.Context(), a.config.Manifest, hash); err == nil || calls != 1 {
		t.Fatal("accepted incomplete batch")
	}
}
