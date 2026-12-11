package app

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// sqlRecorder keeps the text of every statement a pool sends.
type sqlRecorder struct {
	mu  sync.Mutex
	sql []string
}

func (r *sqlRecorder) TraceQueryStart(ctx context.Context, _ *pgx.Conn, data pgx.TraceQueryStartData) context.Context {
	r.mu.Lock()
	r.sql = append(r.sql, data.SQL)
	r.mu.Unlock()
	return ctx
}

func (r *sqlRecorder) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}

// planNodes walks an EXPLAIN (FORMAT JSON) plan tree.
func planNodes(node map[string]any, visit func(map[string]any)) {
	visit(node)
	children, _ := node["Plans"].([]any)
	for _, child := range children {
		if next, ok := child.(map[string]any); ok {
			planNodes(next, visit)
		}
	}
}

// TestRankingVisibilitySetBasedQuery reads the connected runtime's ranking
// visibility over pools hidden by a pool removal, a token removal, a later
// restoration and an erased creator, and checks the verdicts and revision
// digest. The statement it runs must be one set-based query: its plan has no
// correlated subplan and evaluates no OR condition per pool.
func TestRankingVisibilitySetBasedQuery(t *testing.T) {
	h := newPlatformHarness(t)
	ctx := context.Background()

	type seeded struct {
		pool, token, creator string
		visible              bool
		revision             int64
	}
	pools := []seeded{
		{pool: h.pool, token: h.token, creator: h.creator, visible: true},
		{pool: addr(0x9101), token: addr(0x7101), creator: addr(0x5101), visible: false, revision: 3},
		{pool: addr(0x9102), token: addr(0x7102), creator: addr(0x5102), visible: false, revision: 5},
		{pool: addr(0x9103), token: addr(0x7103), creator: addr(0x5103), visible: true, revision: 4},
		{pool: addr(0x9104), token: addr(0x7104), creator: addr(0x5104), visible: false},
		{pool: addr(0x9105), token: addr(0x7105), creator: addr(0x5105), visible: true, revision: 6},
	}
	for i, p := range pools[1:] {
		if _, err := h.dbConn.Exec(ctx, `INSERT INTO indexer.indexer_canonical_creations(token,pool,creator,factory,optical,nft_id,height,block_hash,transaction_hash,transaction_index,log_index,block_timestamp,provenance,payload) VALUES($1,$2,$3,$4,$5,$6,100,$7,$8,0,$9,$10,'{}','{}')`, p.token, p.pool, p.creator, addr(0xfac), addr(0x0b7), i+2, "0x"+strings.Repeat("ab", 32), "0x"+strings.Repeat("cd", 32), i+2, time.Now().Unix()); err != nil {
			t.Fatal(err)
		}
	}
	moderate := func(targetType, targetID, pool, status string, revision int64) {
		t.Helper()
		caseID := uuid.NewString()
		if _, err := h.dbConn.Exec(ctx, `INSERT INTO chat.safety_cases(id,target_type,target_id,pool_id,affected_wallet,reporter,category,description) VALUES($1,$2,$3,$4,$5,$6,'spam','ranking report')`, caseID, targetType, targetID, pool, addr(0xa11ce), addr(0xb0b)); err != nil {
			t.Fatal(err)
		}
		if _, err := h.dbConn.Exec(ctx, `INSERT INTO chat.safety_visibility(target_type,target_id,revision,status,case_id) VALUES($1,$2,$3,$4,$5)`, targetType, targetID, revision, status, caseID); err != nil {
			t.Fatal(err)
		}
	}
	moderate("pool", pools[1].pool, pools[1].pool, "removed", 3)
	moderate("token", pools[2].token, pools[2].pool, "removed", 2)
	moderate("pool", pools[2].pool, pools[2].pool, "restored", 5)
	moderate("token", pools[3].token, pools[3].pool, "restored", 4)
	moderate("pool", pools[5].pool, pools[5].pool, "restored", 6)
	moderate("token", pools[5].token, pools[5].pool, "restored", 1)
	// A removal of something that is not a pool or token never hides a pool.
	moderate("message", pools[5].pool, pools[5].pool, "removed", 9)
	if _, err := h.dbConn.Exec(ctx, `INSERT INTO chat.interaction_erased_wallets(wallet,deletion_case_id,policy_version) VALUES($1,$2,'v1')`, pools[4].creator, uuid.NewString()); err != nil {
		t.Fatal(err)
	}

	recorder := &sqlRecorder{}
	cfg := h.app.pool.Config()
	cfg.ConnConfig.Tracer = recorder
	traced, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(traced.Close)

	value, err := (&socialConnectedRuntime{pool: traced}).rankingVisibility(ctx)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	var got struct {
		Revision string          `json:"revision"`
		Complete bool            `json:"complete"`
		Pools    map[string]bool `json:"pools"`
	}
	if err = json.Unmarshal(raw, &got); err != nil {
		t.Fatal(err)
	}
	sort.Slice(pools, func(i, j int) bool { return pools[i].pool < pools[j].pool })
	digest := sha256.New()
	for _, p := range pools {
		if visible, ok := got.Pools[p.pool]; !ok || visible != p.visible {
			t.Errorf("pool %s visible = %t (listed %t), want %t", p.pool, visible, ok, p.visible)
		}
		fmt.Fprintf(digest, "%s:%t:%d\n", p.pool, p.visible, p.revision)
	}
	if want := fmt.Sprintf("%x", digest.Sum(nil)); !got.Complete || len(got.Pools) != len(pools) || got.Revision != want {
		t.Fatalf("ranking visibility = %+v, want %d pools and revision %s", got, len(pools), want)
	}

	recorder.mu.Lock()
	var statements []string
	for _, sql := range recorder.sql {
		if strings.Contains(sql, "social_canonical_pools") {
			statements = append(statements, sql)
		}
	}
	recorder.mu.Unlock()
	if len(statements) != 1 {
		t.Fatalf("ranking visibility ran %d pool statements, want one: %q", len(statements), statements)
	}
	var plan []map[string]any
	if err = traced.QueryRow(ctx, `EXPLAIN (FORMAT JSON) `+statements[0]).Scan(&plan); err != nil {
		t.Fatal(err)
	}
	if len(plan) != 1 || plan[0]["Plan"] == nil {
		t.Fatalf("plan = %v", plan)
	}
	planNodes(plan[0]["Plan"].(map[string]any), func(node map[string]any) {
		if node["Parent Relationship"] == "SubPlan" {
			t.Errorf("correlated subplan %v (%v) runs once per pool", node["Subplan Name"], node["Node Type"])
		}
		for _, key := range []string{"Filter", "Join Filter", "Index Cond", "Recheck Cond", "Hash Cond", "Merge Cond"} {
			if cond, ok := node[key].(string); ok && strings.Contains(cond, " OR ") {
				t.Errorf("%s node evaluates %s %s per row", node["Node Type"], key, cond)
			}
		}
	})
}
