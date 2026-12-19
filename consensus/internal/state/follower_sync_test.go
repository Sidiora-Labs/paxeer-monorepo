package state

import (
	abci "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/abci/types"
	dbm "github.com/tendermint/tm-db"
	"testing"
)

type responseDB struct {
	dbm.DB
	syncs int
}

func (db *responseDB) SetSync(k, v []byte) error { db.syncs++; return db.DB.SetSync(k, v) }

func TestFollowerResponseBeforeCommit(t *testing.T) {
	db := &responseDB{DB: dbm.NewMemDB()}
	defer db.Close()
	store := dbStore{db: db}
	response := &abci.ResponseFinalizeBlock{AppHash: []byte("app")}
	if err := store.saveFollowerResponses(3, response); err != nil {
		t.Fatal(err)
	}
	if db.syncs != 0 {
		t.Fatal("unexpected sync")
	}
	got, err := store.LoadFinalizeBlockResponses(3)
	if err != nil || string(got.AppHash) != "app" {
		t.Fatalf("cannot replay response: %v", err)
	}
	if err := store.SaveFinalizeBlockResponses(4, response); err != nil || db.syncs != 1 {
		t.Fatalf("default syncs %d, error %v", db.syncs, err)
	}
}

type pruneBatchProbe struct {
	dbm.Batch
	db *pruneDBProbe
}
type pruneDBProbe struct {
	dbm.DB
	syncs int
}

func (db *pruneDBProbe) NewBatch() dbm.Batch { return &pruneBatchProbe{db.DB.NewBatch(), db} }
func (b *pruneBatchProbe) WriteSync() error  { b.db.syncs++; return b.Batch.WriteSync() }

func TestFollowerPruneSync(t *testing.T) {
	db := &pruneDBProbe{DB: dbm.NewMemDB()}
	defer db.Close()
	store := dbStore{db: db}
	for _, reduced := range []bool{true, false} {
		for i := int64(1); i <= 3; i++ {
			if err := store.SaveFinalizeBlockResponses(i, &abci.ResponseFinalizeBlock{AppHash: []byte("app")}); err != nil {
				t.Fatal(err)
			}
		}
		local := store
		local.reducedPruneSync = reduced
		if err := local.PruneFinalizeBlockResponses(3); err != nil {
			t.Fatal(err)
		}
		if _, err := store.LoadFinalizeBlockResponses(2); err == nil {
			t.Fatal("response not pruned")
		}
		if _, err := store.LoadFinalizeBlockResponses(3); err != nil {
			t.Fatal(err)
		}
		if (db.syncs == 0) != reduced {
			t.Fatalf("reduced %v, syncs %d", reduced, db.syncs)
		}
	}
}
