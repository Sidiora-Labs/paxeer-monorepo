package l16

import (
	"errors"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
)

// The indexer writes a committed head row at the chain head it observes, so
// once the typed height trails the chain head there is no head row at exactly
// the typed height. The typed height is accepted below the newest healthy
// head when the completeness rows bind it to a head this stream observed.
func TestAcceptedHeadBelowChainHead(t *testing.T) {
	f := newAcceptedHeadBoundFixture(t)
	hashOf := func(c string) string { return "0x" + strings.Repeat(c, 64) }
	exec := func(t *testing.T, sql string, args ...any) {
		t.Helper()
		if _, err := f.admin.Exec(f.ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	// Typed height 42 (hash a). The stream observed heads at 40 (hash c) and
	// at the chain head 50 (hash b); there is no head row at 42.
	exec(t, `DELETE FROM indexer.indexer_committed_heads WHERE stream_id=$1`, f.stream)
	exec(t, `INSERT INTO indexer.indexer_block_completeness(chain_id,stream_id,height,block_hash,raw_count,fetch_complete,required_decode_complete) VALUES(125,$1,40,$2,0,true,true),(125,$1,41,$3,0,true,true)`, f.stream, hashOf("c"), hashOf("d"))
	exec(t, `INSERT INTO indexer.indexer_committed_heads(chain_id,stream_id,height,block_hash,integrity,source_id) VALUES(125,$1,40,$2,'healthy','canonical-node'),(125,$1,50,$3,'healthy','canonical-node')`, f.stream, hashOf("c"), hashOf("b"))

	bound := func(t *testing.T, hash string) bool {
		t.Helper()
		var accepted bool
		if err := f.transaction(t).QueryRow(f.ctx, acceptedHeadBindingSQL, f.stream, f.height, f.height, f.worker.freshness.MaxLagBlocks, hash).Scan(&accepted); err != nil {
			t.Fatal(err)
		}
		return accepted
	}
	accepts := func(t *testing.T) {
		t.Helper()
		height, hash, err := f.worker.acceptedHeadTx(f.ctx, f.transaction(t))
		if err != nil || height != f.height || hash != f.hash {
			t.Fatalf("accepted head = (%d, %q, %v), want (%d, %q, nil)", height, hash, err, f.height, f.hash)
		}
		if !bound(t, f.hash) {
			t.Fatal("the commit binding refuses the accepted head")
		}
		if bound(t, hashOf("e")) {
			t.Fatal("the commit binding accepts another hash at the accepted height")
		}
	}
	t.Run("below the chain head", accepts)

	for _, tc := range []struct {
		name             string
		do, undo         string
		doArgs, undoArgs []any
		maxLag           int64
		restoreLag       int64
	}{
		{name: "anchor hash differs from its completeness row", do: `UPDATE indexer.indexer_block_completeness SET block_hash=$2 WHERE stream_id=$1 AND height=40`, undo: `UPDATE indexer.indexer_block_completeness SET block_hash=$2 WHERE stream_id=$1 AND height=40`, doArgs: []any{hashOf("e")}, undoArgs: []any{hashOf("c")}},
		{name: "anchor block incomplete", do: `UPDATE indexer.indexer_block_completeness SET fetch_complete=false WHERE stream_id=$1 AND height=40`, undo: `UPDATE indexer.indexer_block_completeness SET fetch_complete=true WHERE stream_id=$1 AND height=40`},
		{name: "anchor quarantined", do: `UPDATE indexer.indexer_committed_heads SET integrity='quarantined' WHERE stream_id=$1 AND height=40`, undo: `UPDATE indexer.indexer_committed_heads SET integrity='healthy' WHERE stream_id=$1 AND height=40`},
		{name: "anchor observed by another stream only", do: `UPDATE indexer.indexer_committed_heads SET stream_id=$1||'-other' WHERE stream_id=$1 AND height=40`, undo: `UPDATE indexer.indexer_committed_heads SET stream_id=$1 WHERE stream_id=$1||'-other' AND height=40`},
		{name: "anchor beyond the lag bound", maxLag: 1, restoreLag: f.worker.freshness.MaxLagBlocks},
		{name: "chain head below the typed height", do: `DELETE FROM indexer.indexer_committed_heads WHERE stream_id=$1 AND height=50`, undo: `INSERT INTO indexer.indexer_committed_heads(chain_id,stream_id,height,block_hash,integrity,source_id) VALUES(125,$1,50,$2,'healthy','canonical-node')`, undoArgs: []any{hashOf("b")}},
		{name: "chain head quarantined", do: `UPDATE indexer.indexer_committed_heads SET integrity='quarantined' WHERE stream_id=$1 AND height=50`, undo: `UPDATE indexer.indexer_committed_heads SET integrity='healthy' WHERE stream_id=$1 AND height=50`},
		{name: "another hash observed at the typed height", do: `INSERT INTO indexer.indexer_committed_heads(chain_id,stream_id,height,block_hash,integrity,source_id) VALUES(125,$1||'-other',42,$2,'healthy','other-node')`, undo: `DELETE FROM indexer.indexer_committed_heads WHERE stream_id=$1||'-other' AND height=42`, doArgs: []any{hashOf("e")}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if tc.maxLag > 0 {
				f.worker.freshness.MaxLagBlocks = tc.maxLag
			} else {
				exec(t, tc.do, append([]any{f.stream}, tc.doArgs...)...)
			}
			height, hash, err := f.worker.acceptedHeadTx(f.ctx, f.transaction(t))
			if !errors.Is(err, pgx.ErrNoRows) || height != 0 || hash != "" {
				t.Errorf("accepted head = (%d, %q, %v), want (0, empty, ErrNoRows)", height, hash, err)
			}
			if bound(t, f.hash) {
				t.Error("the commit binding accepts an unbound head")
			}
			if tc.maxLag > 0 {
				f.worker.freshness.MaxLagBlocks = tc.restoreLag
			} else {
				exec(t, tc.undo, append([]any{f.stream}, tc.undoArgs...)...)
			}
			accepts(t)
		})
	}
}
