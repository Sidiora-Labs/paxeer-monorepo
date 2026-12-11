package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
)

// retentionIndex is one registered concurrent index serving a retention delete.
type retentionIndex struct {
	id, predecessor        int64
	service, schema, table string
	name, column           string
	// source is the repository file holding the retention delete and
	// statement a unique fragment of its SQL.
	source, statement string
}

var retentionIndexes = []retentionIndex{
	{
		id: 210005, predecessor: 210003, service: "core/discovery", schema: "narrative_discovery", table: "snapshots",
		name: "narrative_snapshot_expiry", column: "expires_at",
		source: "services/launchpad/discovery/runtime.go", statement: "DELETE FROM narrative_discovery.snapshots",
	},
	{
		id: 210006, predecessor: 210004, service: "core/notifications", schema: "discovery_notifications", table: "inbox",
		name: "notification_inbox_created", column: "created_at",
		source: "services/launchpad/notifications/retention.go", statement: "DELETE FROM discovery_notifications.inbox",
	},
}

func (r retentionIndex) plan() production.OnlineIndexPlan {
	return production.OnlineIndexPlan{Schema: r.schema, Table: r.table, Name: r.name, Columns: []string{r.column}}
}

func TestRetentionIndexesRegistration(t *testing.T) {
	root := coordinatortest.RepositoryRoot(t)
	bundle, err := loadBundle(filepath.Join(root, "migrations"))
	if err != nil {
		t.Fatal(err)
	}
	position := map[int64]int{}
	for i, id := range bundle.registry.ApplicationOrder {
		position[id] = i
	}
	for _, index := range retentionIndexes {
		t.Run(index.name, func(t *testing.T) {
			migration, ok := bundle.catalog[index.id]
			if !ok || migration.TransactionMode != "nontransactional" || migration.OnlineIndex == nil {
				t.Fatalf("migration %d requires a registered online index", index.id)
			}
			if migration.Service != index.service || migration.Schema != index.schema || migration.OwnerLane != "L21" || migration.Path != fmt.Sprintf("migrations/%d.sql", index.id) || migration.Destructive {
				t.Fatalf("migration %d registration: %+v", index.id, migration)
			}
			if !reflect.DeepEqual(*migration.OnlineIndex, index.plan()) {
				t.Fatalf("migration %d index plan: %+v", index.id, *migration.OnlineIndex)
			}
			statement, err := migration.OnlineIndex.CreateSQL()
			want := fmt.Sprintf(`CREATE INDEX CONCURRENTLY %q ON %q.%q (%q);`, index.name, index.schema, index.table, index.column)
			if err != nil || statement != want || string(bundle.sql[index.id]) != want {
				t.Fatalf("migration %d SQL: %q %v", index.id, bundle.sql[index.id], err)
			}
			if migration.SHA256 != production.Checksum([]byte(want)) || !reflect.DeepEqual(migration.PredecessorIDs, []int64{index.predecessor}) {
				t.Fatalf("migration %d checksum or predecessors differ", index.id)
			}
			if position[index.id] <= position[index.predecessor] {
				t.Fatalf("migration %d is ordered before its predecessor", index.id)
			}
		})
	}
}

func TestRetentionIndexesApplyAndReadiness(t *testing.T) {
	if os.Getenv("COORDINATOR_TEST_POSTGRES_DSN") == "" {
		t.Fatal("COORDINATOR_TEST_POSTGRES_DSN is required")
	}
	directory := filepath.Join(coordinatortest.RepositoryRoot(t), "migrations")
	bundle, err := loadBundle(directory)
	if err != nil {
		t.Fatal(err)
	}
	roles := append([]production.RoleManifest(nil), bundle.roles...)
	for _, owner := range bundle.owners {
		roles = append(roles, production.RoleManifest{OwnerRole: owner, RuntimeRole: owner})
	}
	dsn, conn := emptyDatabase(t, testTag(t), roles)
	t.Setenv("LAUNCHPAD_ADMIN_DATABASE_URL", dsn)
	command(t, "apply", "--migrations", directory)
	for _, index := range retentionIndexes {
		state, err := production.InspectOnlineIndex(t.Context(), conn, index.plan())
		if err != nil || !state.Exists || !state.Valid || !state.Ready || !state.DefinitionMatches || state.Unique {
			t.Fatalf("%s catalog: %+v %v", index.name, state, err)
		}
	}
	command(t, "region", "--migrations", directory, "--region", "local-region")
	for _, role := range []string{"api_rest_runtime", "api_runtime"} {
		t.Run(role, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "expected.json")
			digest, err := bundle.expected(t.Context(), conn, "core/api", role, "local-region", path)
			if err != nil {
				t.Fatal(err)
			}
			raw, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			want, err := production.LoadExpectedSchema(raw, digest)
			if err != nil {
				t.Fatal(err)
			}
			for _, index := range retentionIndexes {
				if want.Migrations[index.id] != bundle.catalog[index.id].SHA256 {
					t.Fatalf("expected schema lacks migration %d", index.id)
				}
			}
		})
	}
	command(t, "apply", "--migrations", directory)
	for _, index := range retentionIndexes {
		var applied, attempts int
		if err := conn.QueryRow(t.Context(), `SELECT (SELECT count(*) FROM migration_control.applied_migrations WHERE migration_id=$1 AND checksum=$2),(SELECT count(*) FROM migration_control.migration_attempts WHERE migration_id=$1 AND state='applied')`, index.id, bundle.catalog[index.id].SHA256).Scan(&applied, &attempts); err != nil || applied != 1 || attempts != 1 {
			t.Fatalf("migration %d publication: applied=%d attempts=%d: %v", index.id, applied, attempts, err)
		}
	}
}

// retentionStatement returns the SQL of the retention delete in a repository
// source file and the line holding it.
func retentionStatement(t *testing.T, root string, index retentionIndex) (string, int) {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(root, index.source))
	if err != nil {
		t.Fatal(err)
	}
	found, line := "", 0
	for i, text := range strings.Split(string(raw), "\n") {
		_, rest, ok := strings.Cut(text, "`")
		if !ok {
			continue
		}
		statement, _, ok := strings.Cut(rest, "`")
		if ok && strings.HasPrefix(statement, index.statement) {
			if found != "" {
				t.Fatalf("%s holds more than one %s", index.source, index.statement)
			}
			found, line = statement, i+1
		}
	}
	if found == "" {
		t.Fatalf("%s holds no %s", index.source, index.statement)
	}
	return found, line
}

// planScans lists every scan node of a JSON plan as "node type/relation/index".
func planScans(node map[string]any, scans *[]string) {
	if kind, _ := node["Node Type"].(string); strings.Contains(kind, "Scan") {
		relation, _ := node["Relation Name"].(string)
		index, _ := node["Index Name"].(string)
		*scans = append(*scans, kind+"/"+relation+"/"+index)
	}
	children, _ := node["Plans"].([]any)
	for _, child := range children {
		if next, ok := child.(map[string]any); ok {
			planScans(next, scans)
		}
	}
}

func TestRetentionDeletesUseIndexScans(t *testing.T) {
	database := coordinatortest.Bootstrap(t, os.Getenv("COORDINATOR_TEST_POSTGRES_DSN"), "api_rest_runtime")
	ctx := t.Context()
	admin, err := pgx.Connect(ctx, database.AdminDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = admin.Close(ctx) }()
	now := time.Date(2026, 6, 1, 0, 0, 0, 0, time.UTC)
	// A retained population with a small eligible tail, as in steady state:
	// the workers delete in bounded batches every tick. The snapshot table is
	// large enough that one batch of key lookups is cheaper than reading it.
	for _, seed := range []string{
		`INSERT INTO narrative_discovery.snapshots(id,account_id,preference_revision,graph_revision,algorithm,document,expires_at)
		 SELECT 'snapshot-'||g,'account-'||(g%500),1,1,'ranked','{}'::jsonb,$1::timestamptz+make_interval(secs=>CASE WHEN g%500=0 THEN -g ELSE g END)
		 FROM generate_series(1,500000) g`,
		`INSERT INTO discovery_notifications.inbox(id,account_id,trigger_id,template_version,document,created_at)
		 SELECT 'notification-'||g,'account-'||(g%500),'trigger-'||g,'v1','{}'::jsonb,$1::timestamptz-make_interval(days=>CASE WHEN g%500=0 THEN 40 ELSE 0 END,secs=>g)
		 FROM generate_series(1,100000) g`,
		`ANALYZE narrative_discovery.snapshots`,
		`ANALYZE discovery_notifications.inbox`,
	} {
		var args []any
		if strings.Contains(seed, "$1") {
			args = append(args, now)
		}
		if _, err := admin.Exec(ctx, seed, args...); err != nil {
			t.Fatal(err)
		}
	}
	runtime, err := pgx.Connect(ctx, database.Runtimes["api_rest_runtime"].DSN)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = runtime.Close(ctx) }()
	root := coordinatortest.RepositoryRoot(t)
	for _, index := range retentionIndexes {
		t.Run(index.name, func(t *testing.T) {
			statement, line := retentionStatement(t, root, index)
			args := []any{now}
			if index.table == "inbox" {
				// Store.Retain with a thirty-day window and its largest batch.
				args = []any{now.Add(-30 * 24 * time.Hour), 1000}
			}
			var raw []byte
			if err := runtime.QueryRow(ctx, "EXPLAIN (FORMAT JSON) "+statement, args...).Scan(&raw); err != nil {
				t.Fatalf("%s:%d: %v", index.source, line, err)
			}
			var plans []map[string]any
			if err := json.Unmarshal(raw, &plans); err != nil || len(plans) != 1 {
				t.Fatalf("%s:%d plan: %v", index.source, line, err)
			}
			top, _ := plans[0]["Plan"].(map[string]any)
			var scans []string
			planScans(top, &scans)
			used := false
			for _, scan := range scans {
				if strings.HasPrefix(scan, "Seq Scan/"+index.table+"/") {
					t.Fatalf("%s:%d scans %s sequentially: %v", index.source, line, index.table, scans)
				}
				for _, kind := range []string{"Index Scan", "Index Only Scan", "Bitmap Index Scan"} {
					if strings.HasPrefix(scan, kind+"/") && strings.HasSuffix(scan, "/"+index.name) {
						used = true
					}
				}
			}
			if !used {
				t.Fatalf("%s:%d does not use %s: %v", index.source, line, index.name, scans)
			}
			t.Logf("%s:%d %v", index.source, line, scans)
		})
	}
}
