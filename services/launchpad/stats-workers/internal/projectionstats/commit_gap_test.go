package projectionstats

import (
	"errors"
	"testing"
	"time"
)

func TestPublicStatsWaitsForMatchingAccountingCommit(t *testing.T) {
	f := newPublicFixture(t)
	projector := f.projector()
	now := time.Unix(f.real.Blocks["33963749"].Timestamp+60, 0)
	f.ingestReal()
	f.advance(33963761, f.real.Blocks["33963761"].Hash)
	f.exec("CREATE TABLE stats.held_commit AS SELECT * FROM stats.accounting_market_commits ORDER BY sequence DESC LIMIT 1")
	f.exec("DELETE FROM stats.accounting_market_commits WHERE source_fill_id IN (SELECT source_fill_id FROM stats.held_commit)")
	result, err := projector.RefreshOnce(f.ctx, now)
	if !errors.Is(err, ErrAccountingPending) || !errors.Is(err, ErrUnavailable) || result.Appended != 0 {
		t.Fatal(result, err)
	}
	f.exec("INSERT INTO stats.accounting_market_commits SELECT * FROM stats.held_commit")
	result, err = projector.RefreshOnce(f.ctx, now)
	if err != nil || result.Appended != 1 || result.Prices != 1 {
		t.Fatal(result, err)
	}
}
