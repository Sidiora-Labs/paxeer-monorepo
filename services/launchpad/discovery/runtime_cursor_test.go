package discovery

import (
	"context"
	"testing"
	"time"
)

func TestCursorWrapAndIdleEvaluation(t *testing.T) {
	s, _, _ := proofDiscoveryStore(t)
	ctx := context.Background()
	runtime := Runtime{Store: s}
	check := func(limit, expected int, want string) {
		t.Helper()
		n, err := runtime.EvaluateBatch(ctx, limit, time.Now())
		if err != nil || n != expected {
			t.Fatalf("evaluated %d rules, want %d: %v", n, expected, err)
		}
		var cursor string
		if err := s.DB.QueryRowContext(ctx, "SELECT last_rule_id FROM narrative_discovery.evaluation_cursor").Scan(&cursor); err != nil || cursor != want {
			t.Fatalf("cursor %q, want %q: %v", cursor, want, err)
		}
	}
	check(2, 0, "")
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO narrative_discovery.rules(id,account_id,document,checkpoint)
 SELECT id,'owner',jsonb_build_object('ID',id,'Disabled',id='b'),'{}' FROM unnest(ARRAY['a','b','c','d']) AS id`); err != nil {
		t.Fatal(err)
	}
	check(2, 2, "c")
	check(2, 2, "a")
	check(100, 3, "a")
	var unchanged bool
	if err := s.DB.QueryRowContext(ctx, `SELECT bool_and(last_reason=CASE WHEN id='b' THEN '' ELSE 'price_context_missing' END) FROM narrative_discovery.rules`).Scan(&unchanged); err != nil || !unchanged {
		t.Fatalf("unexpected rule status: %v", err)
	}
}
