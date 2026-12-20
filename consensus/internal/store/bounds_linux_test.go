package store

import (
	"fmt"
	"math/rand"
	"runtime"
	"testing"
	"time"

	"github.com/syndtr/goleveldb/leveldb/opt"
	dbm "github.com/tendermint/tm-db"
	"golang.org/x/sys/unix"

	"github.com/Sidiora-Labs/Paxeer-X-Network/consensus/types"
)

// BenchmarkPrunedBounds needs about 11 GiB of temporary disk. Run with
// -run '^$' -bench BenchmarkPrunedBounds -timeout 45m. Use thread CPU time
// to exclude concurrent compaction and the writer from the cost per read.
func BenchmarkPrunedBounds(b *testing.B) {
	state, _, cleanup, err := makeStateAndBlockStore(b.TempDir())
	if err != nil {
		b.Fatal(err)
	}
	defer cleanup()
	// Skip fsync during the 300k-block setup only. Reopen with defaults before measuring.
	dir := b.TempDir()
	db, err := dbm.NewGoLevelDBWithOpts("blocks", dir, &opt.Options{NoSync: true, WriteBuffer: 32 << 20})
	if err != nil {
		b.Fatal(err)
	}

	bs := NewBlockStore(db)
	rng := rand.New(rand.NewSource(1))
	tx := make(types.Tx, 32<<10)
	proposer := state.Validators.GetProposer().Address
	last := makeTestCommit(0, time.Now())
	save := func(h int64) {
		rng.Read(tx[:4096])
		for i := 4096; i < len(tx); i *= 2 {
			copy(tx[i:], tx[:i])
		}
		block := state.MakeBlock(h, []types.Tx{tx}, last, nil, proposer)
		parts, err := block.MakePartSet(types.BlockPartSizeBytes)
		if err != nil {
			panic(err)
		}
		next := makeTestCommit(h, time.Now())
		bs.SaveBlock(block, parts, next)
		last = next
	}
	prune := func(h int64, n uint64) {
		got, err := bs.PruneBlocks(h)
		if err != nil || got != n {
			panic("unexpected prune result")
		}
	}
	const top = 300000
	for h := int64(1); h <= top; h++ {
		save(h)
		if h%25000 == 0 {
			b.Logf("saved %d", h)
		}
	}
	if err := db.Close(); err != nil {
		b.Fatal(err)
	}
	db, err = dbm.NewGoLevelDB("blocks", dir)
	if err != nil {
		b.Fatal(err)
	}
	defer db.Close()
	bs = NewBlockStore(db)
	clock := func() int64 {
		var ts unix.Timespec
		if err := unix.ClockGettime(unix.CLOCK_THREAD_CPUTIME_ID, &ts); err != nil {
			panic(err)
		}
		return ts.Nano()
	}
	measure := func(stage string) {
		for _, op := range []struct {
			name string
			read func() int64
		}{
			{"Base", bs.Base}, {"Height", bs.Height},
			// Same-store controls use the original key range, with compaction active.
			{"IteratorBase", func() int64 { return edgeHeight(db.Iterator(blockMetaKey(1), blockMetaKey(1<<63-1))) }},
			{"IteratorHeight", func() int64 { return edgeHeight(db.ReverseIterator(blockMetaKey(1), blockMetaKey(1<<63-1))) }},
			{"Meta", func() int64 { return bs.LoadBlockMeta(top - 1).Header.Height }},
			{"Commit", func() int64 { return bs.LoadBlockCommit(top - 1).Height }},
			{"Part", func() int64 { return int64(len(bs.LoadBlockPart(top-1, 0).Bytes)) }},
		} {
			b.Run(stage+"/"+op.name, func(b *testing.B) {
				runtime.LockOSThread()
				defer runtime.UnlockOSThread()
				start := clock()
				for b.Loop() {
					op.read()
				}
				b.ReportMetric(float64(clock()-start)/float64(b.N), "cpu-ns/op")
			})
		}
	}
	measure("full")
	prune(200001, 200000)
	measure("pruned")
	// Let multiple single-block pruning cycles finish before sampling.
	for h := int64(top + 1); h <= top+10; h++ {
		save(h)
		prune(h-99999, 1)
	}
	done := make(chan struct{})
	stopped := make(chan int64)
	go func() {
		for h := int64(top + 11); ; h++ {
			save(h)
			prune(h-99999, 1)
			select {
			case <-done:
				stopped <- h
				return
			default:
			}
		}
	}()
	measure("rolling")
	close(done)
	h := <-stopped
	if bs.Height() != h || bs.Base() != h-99999 {
		b.Fatal("wrong retained range")
	}
	b.Logf("rolled %d blocks", h-top)
}

// BenchmarkBaseTombstones isolates the low-key seek. Keep the deletes in
// one memtable so background compaction cannot erase the independent variable.
func BenchmarkBaseTombstones(b *testing.B) {
	for _, deleted := range []int64{0, 1000, 10000, 100000} {
		b.Run(fmt.Sprint(deleted), func(b *testing.B) {
			db, err := dbm.NewGoLevelDBWithOpts("bounds", b.TempDir(), &opt.Options{WriteBuffer: 32 << 20})
			if err != nil {
				b.Fatal(err)
			}
			defer db.Close()
			batch := db.NewBatch()
			defer batch.Close()
			for h := int64(1); h <= deleted; h++ {
				if err := batch.Delete(blockMetaKey(h)); err != nil {
					b.Fatal(err)
				}
			}
			if err := batch.Set(blockMetaKey(deleted+1), []byte{1}); err != nil {
				b.Fatal(err)
			}
			if err := batch.WriteSync(); err != nil {
				b.Fatal(err)
			}
			bs := NewBlockStore(db)
			for b.Loop() {
				if bs.Base() != deleted+1 {
					b.Fatal("incorrect base")
				}
			}
		})
	}
}
