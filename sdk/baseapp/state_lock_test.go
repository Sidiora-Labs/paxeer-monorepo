package baseapp

import (
	"sync"
	"testing"

	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
)

func TestCheckContextDuringHeaderUpdate(t *testing.T) {
	st := &state{mtx: &sync.RWMutex{}}
	app := &BaseApp{checkState: st, checkTxStateLock: &sync.RWMutex{}}
	start := make(chan struct{})
	var wg sync.WaitGroup
	wg.Go(func() {
		<-start
		for i := range 1000 {
			st.setHeaderHash([]byte{byte(i), byte(i)})
		}
	})
	close(start)
	for range 1000 {
		hash := app.GetCheckCtx().HeaderHash()
		if len(hash) != 0 && (len(hash) != 2 || hash[0] != hash[1]) {
			t.Errorf("inconsistent header hash %x", hash)
			break
		}
	}
	wg.Wait()
}

func TestCheckContextIsSnapshot(t *testing.T) {
	st := &state{mtx: &sync.RWMutex{}}
	app := &BaseApp{checkState: st, checkTxStateLock: &sync.RWMutex{}}
	got := app.GetCheckCtx()
	st.SetContext(sdk.Context{}.WithHeaderHash([]byte{1}))
	if len(got.HeaderHash()) != 0 {
		t.Fatal("check context changed after return")
	}
}
