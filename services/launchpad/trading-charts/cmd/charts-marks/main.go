// charts-marks reprojects a single pool from the existing chart inbox.
package main

import (
	"context"
	"log"
	"os"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/engine"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/store"
	"github.com/jackc/pgx/v5/pgxpool"
)

func main() {
	if len(os.Args) != 4 {
		log.Fatal("usage: charts-marks schema pool run_id (standard PG environment)")
	}
	ctx := context.Background()
	db, err := pgxpool.New(ctx, "")
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()
	st, err := store.NewExact(db, os.Args[1])
	if err != nil {
		log.Fatal(err)
	}
	start := time.Now()
	count, err := engine.RepricePool(ctx, st, os.Args[2], os.Args[3])
	if err != nil {
		log.Fatal(err)
	}
	if count == 0 {
		log.Printf("already current in %d ms", time.Since(start).Milliseconds())
		return
	}
	log.Printf("promoted %d fills in %d ms", count, time.Since(start).Milliseconds())
}
