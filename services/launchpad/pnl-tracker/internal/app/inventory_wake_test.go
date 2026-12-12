package app

import (
	"context"
	"testing"
	"time"
)

func TestInventoryCommitWakesTransferPass(t *testing.T) {
	a := App{inventoryWake: make(chan struct{}, 1)}
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	a.inventoryCommitted()
	a.inventoryCommitted()
	if !a.backgroundJobPause(ctx, transferJob, time.Second) || len(a.inventoryWake) != 0 {
		t.Fatal("transfer pass missed commit")
	}
}
