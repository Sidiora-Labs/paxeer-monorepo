package storage

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/media/gateway/internal/internaltest"
	sharedstorage "github.com/Sidiora-Technologies/KindleLaunch/shared/storage"
	"github.com/jackc/pgx/v5"
)

func pictureAuthority(t *testing.T) (*Authority, context.Context) {
	t.Helper()
	a, ctx := connectedAuthority(t)
	metadata := pgx.Identifier{a.MetadataSchema}.Sanitize()
	connectedProductionView(t, a, "390001.sql", `CREATE TABLE "metadata"."asset_details_v2"`, `"metadata"`, metadata)
	for _, name := range []string{"assets", "pools", "documents", "asset_details_v2"} {
		connectedProductionView(t, a, "390001.sql", "CREATE VIEW metadata."+name+"_v2 ", "metadata.", metadata+".")
	}
	connectedProductionView(t, a, "370001.sql", "CREATE VIEW chat.safety_visibility_v2 ", "chat.", pgx.Identifier{a.SafetySchema}.Sanitize()+".")
	a.productionViews = true
	return a, ctx
}

func pictureID(i int) string { return fmt.Sprintf("00000000-0000-4000-8000-%012d", i) }
func pictureKeys(hash string) map[string]string {
	keys := map[string]string{}
	for _, size := range []string{"256", "512", "1024"} {
		keys[size] = "approved/" + hash + "/" + size + "/" + strings.Repeat("b", 64) + ".png"
	}
	return keys
}

func addPicture(t *testing.T, ctx context.Context, a *Authority, i int, hash string, created time.Time, hold bool) {
	t.Helper()
	pool := fmt.Sprintf("0x%040x", i)
	if _, err := a.Pool.Exec(ctx, "INSERT INTO "+pgx.Identifier{a.MetadataSchema, "pools"}.Sanitize()+"(pool,token,creator) VALUES($1,$1,$1)", pool); err != nil {
		t.Fatal(err)
	}
	if _, err := a.Pool.Exec(ctx, "INSERT INTO "+pgx.Identifier{a.MetadataSchema, "assets"}.Sanitize()+"(id,pool,hash,state,object_key,scanner_engine,scanner_revision,size) VALUES($1,$2,$3,'APPROVED',$4,'clamd','revision',128)", pictureID(i), pool, hash, "approved/"+hash); err != nil {
		t.Fatal(err)
	}
	if _, err := a.Pool.Exec(ctx, "INSERT INTO "+pgx.Identifier{a.MetadataSchema, "asset_details_v2"}.Sanitize()+"(asset_id,mime,width,height,variants,created_at,investigation_hold) VALUES($1,'image/png',256,256,$2,$3,$4)", pictureID(i), pictureKeys(hash), created, hold); err != nil {
		t.Fatal(err)
	}
}

func TestSharedPictureAllowed(t *testing.T) {
	for _, older := range []int{2, 1} {
		t.Run(fmt.Sprintf("older_id_%d", older), func(t *testing.T) {
			a, ctx := pictureAuthority(t)
			hash := strings.Repeat("a", 64)
			created := time.Now().UTC().Truncate(time.Microsecond).Add(-4 * time.Hour)
			addPicture(t, ctx, a, older, hash, created, false)
			if err := a.ImportApprovedLineage(ctx, pictureID(older)); err != nil {
				t.Fatal(err)
			}
			addPicture(t, ctx, a, 3-older, hash, created.Add(3*time.Hour), false)
			for size, key := range pictureKeys(hash) {
				if err := a.Allowed(ctx, key); err != nil {
					t.Errorf("Allowed(%s) after copy: %v", size, err)
				}
			}
			if _, err := a.ImportApprovedBatch(ctx); err != nil {
				t.Fatal(err)
			}
			for size, key := range pictureKeys(hash) {
				if err := a.Allowed(ctx, key); err != nil {
					t.Errorf("Allowed(%s) after batch: %v", size, err)
				}
			}
		})
	}
}

func TestSharedPictureRetentionAndDelete(t *testing.T) {
	for _, held := range []int{0, 1, 2} {
		for _, first := range []int{1, 2} {
			t.Run(fmt.Sprintf("held_%d_first_%d", held, first), func(t *testing.T) {
				a, ctx := pictureAuthority(t)
				hash := strings.Repeat("c", 64)
				older := time.Now().UTC().Truncate(time.Microsecond).Add(-4 * time.Hour)
				later := older.Add(3 * time.Hour)
				addPicture(t, ctx, a, 1, hash, older, held == 1)
				addPicture(t, ctx, a, 2, hash, later, held == 2)
				for _, i := range []int{first, 3 - first} {
					if err := a.ImportApprovedLineage(ctx, pictureID(i)); err != nil {
						t.Fatal(err)
					}
				}
				versions := func() string {
					t.Helper()
					var value string
					if err := a.Pool.QueryRow(ctx, "SELECT string_agg(xmin::text,',' ORDER BY object_key) FROM "+a.table("lineage")).Scan(&value); err != nil {
						t.Fatal(err)
					}
					return value
				}
				before := versions()
				if err := a.ImportApprovedLineage(ctx, pictureID(1)); err != nil {
					t.Fatal(err)
				}
				if err := a.Allowed(ctx, pictureKeys(hash)["256"]); err != nil {
					t.Fatal(err)
				}
				if after := versions(); before != after || strings.Count(after, ",") != 4 {
					t.Fatalf("xmin changed or wrong row count: %s -> %s", before, after)
				}
				store := internaltest.NewStore(t, "gateway-twin-picture")
				check := func(key, kind string, until time.Time, hold bool) {
					t.Helper()
					var match bool
					if err := a.Pool.QueryRow(ctx, "SELECT kind=$2 AND retain_until=$3 AND legal_hold=$4 FROM "+a.table("lineage")+" WHERE object_key=$1", key, kind, until, hold).Scan(&match); err != nil || !match {
						t.Fatalf("%s retention/hold mismatch: %v", kind, err)
					}
					if err := store.Put(ctx, key, strings.NewReader("image"), 5, "image/png"); err != nil {
						t.Fatal(err)
					}
				}
				keys := pictureKeys(hash)
				for _, key := range keys {
					check(key, variantKind, later.Add(365*24*time.Hour), held != 0)
				}
				keys["first"] = "quarantine/" + pictureID(1)
				keys["second"] = "quarantine/" + pictureID(2)
				check(keys["first"], originalKind, older.Add(30*24*time.Hour), held == 1)
				check(keys["second"], originalKind, later.Add(30*24*time.Hour), held == 2)
				if _, err := a.Restrict(ctx, hash, 2, deletedState); err != nil {
					t.Fatal(err)
				}
				worker := DeleteWorker{Authority: a, Stores: map[string]*sharedstorage.Client{originalKind: store, variantKind: store}}
				if worked, err := worker.RunOne(ctx); !worked || err != nil {
					t.Fatal(worked, err)
				}
				for label, key := range keys {
					_, err := store.Head(ctx, key)
					if (held != 0 && err != nil) || (held == 0 && !errors.Is(err, sharedstorage.ErrNotFound)) {
						t.Fatalf("%s after deletion, held %d: %v", label, held, err)
					}
				}
				var removed int
				if err := a.Pool.QueryRow(ctx, "SELECT count(*) FROM "+a.table("lineage")+" WHERE removed_at IS NOT NULL").Scan(&removed); err != nil || (held == 0 && removed != 5) || (held != 0 && removed != 0) {
					t.Fatalf("removed=%d err=%v", removed, err)
				}
				t.Logf("xmin stable across import and view, removed %d of 5", removed)
			})
		}
	}
}

func TestSharedPictureBatchProgress(t *testing.T) {
	for _, step := range []string{"import", "deletion_intake"} {
		t.Run(step, func(t *testing.T) {
			a, ctx := pictureAuthority(t)
			created := time.Now().UTC()
			for i := 1; i <= 38; i++ {
				hash := fmt.Sprintf("%064x", i)
				if step == "deletion_intake" && i <= 33 {
					hash = fmt.Sprintf("!bad-%02d", i)
				}
				addPicture(t, ctx, a, i, hash, created, false)
			}
			run := a.ImportApprovedBatch
			query := "SELECT count(*) FROM " + a.table("lineage") + " WHERE kind='original'"
			if step == "deletion_intake" {
				run = a.IntakeDeletedAssets
				query = "SELECT count(*) FROM " + a.table("tombstones")
				if _, err := a.Pool.Exec(ctx, "UPDATE "+a.metadata("assets")+" SET state='DELETED'"); err != nil {
					t.Fatal(err)
				}
			} else {
				if _, err := a.Pool.Exec(ctx, "UPDATE "+a.metadata("asset_details_v2")+" SET variants='{}' WHERE asset_id<=$1", pictureID(33)); err != nil {
					t.Fatal(err)
				}
			}
			for pass, want := range []int{0, 5, 0} {
				count, err := run(ctx)
				if count != want || !errors.Is(err, ErrConflict) {
					t.Fatalf("pass %d successes=%d err=%v", pass+1, count, err)
				}
				failures := err.(interface{ Unwrap() []error }).Unwrap()
				start, n := 1, 32
				if pass == 1 {
					start, n = 33, 1
				}
				if len(failures) != n {
					t.Fatalf("failures=%d want %d", len(failures), n)
				}
				for index, err := range failures {
					var asset *AssetError
					if !errors.As(err, &asset) || asset.ID != pictureID(start+index) {
						t.Fatalf("wrong error %v", err)
					}
				}
				t.Logf("pass %d successes=%d failures=%d", pass+1, count, n)
			}
			var count int
			if err := a.Pool.QueryRow(ctx, query).Scan(&count); err != nil || count != 5 {
				t.Fatal(count, err)
			}
		})
	}
}

func TestAssetBatchStopsAtUnavailable(t *testing.T) {
	calls := 0
	count, err := processAssets([]error{nil, ErrRestricted, ErrUnavailable, nil}, func(err error) (string, error) { calls++; return pictureID(calls), err })
	if count != 1 || calls != 3 || !errors.Is(err, ErrUnavailable) || !errors.Is(err, ErrRestricted) {
		t.Fatal(count, calls, err)
	}
}

func TestSharedPictureModeration(t *testing.T) {
	for _, target := range []int{1, 2} {
		t.Run(fmt.Sprintf("target_%d", target), func(t *testing.T) {
			a, ctx := pictureAuthority(t)
			hash := strings.Repeat("d", 64)
			created := time.Now().Add(-4 * time.Hour)
			addPicture(t, ctx, a, 1, hash, created, false)
			addPicture(t, ctx, a, 2, hash, created.Add(3*time.Hour), false)
			if count, err := a.ImportApprovedBatch(ctx); count != 2 || err != nil {
				t.Fatal(count, err)
			}
			exec := func(query string, args ...any) {
				t.Helper()
				if _, err := a.Pool.Exec(ctx, query, args...); err != nil {
					t.Fatal(err)
				}
			}
			check := func(reason string, want error) {
				t.Helper()
				for size, key := range pictureKeys(hash) {
					if err := a.Allowed(ctx, key); !errors.Is(err, want) {
						t.Fatalf("%s size %s: got %v want %v", reason, size, err, want)
					}
				}
			}
			check("approved", nil)
			pool := fmt.Sprintf("0x%040x", target)
			id := pictureID(target)
			exec("INSERT INTO "+pgx.Identifier{a.MetadataSchema, "documents"}.Sanitize()+"(pool,blocked) VALUES($1,true)", pool)
			check("document blocked", ErrRestricted)
			exec("UPDATE " + a.metadata("documents") + " SET blocked=false")
			exec("UPDATE "+a.metadata("assets")+" SET state='DELETED' WHERE id=$1", id)
			check("asset deleted", ErrRestricted)
			exec("UPDATE "+a.metadata("assets")+" SET state='APPROVED',scanner_revision='' WHERE id=$1", id)
			check("missing scanner revision", ErrRestricted)
			exec("UPDATE "+a.metadata("assets")+" SET scanner_revision='1',scanner_engine='' WHERE id=$1", id)
			check("missing scanner engine", ErrRestricted)
			exec("UPDATE "+a.metadata("assets")+" SET scanner_engine='clamd' WHERE id=$1", id)
			exec("INSERT INTO "+pgx.Identifier{a.SafetySchema, "safety_cases"}.Sanitize()+"(id,target_type,target_id,reporter,category,description) VALUES($1,'token',$2,'fixture','spam','fixture')", id, pool)
			exec("INSERT INTO "+pgx.Identifier{a.SafetySchema, "safety_visibility"}.Sanitize()+"(target_type,target_id,status,revision,case_id) VALUES('token',$1,'removed',1,$2)", pool, id)
			check("token removed", ErrRestricted)
			exec("UPDATE "+a.safety("safety_visibility")+" SET target_type='asset',target_id=$1", id)
			check("asset removed", ErrRestricted)
			exec("UPDATE " + a.safety("safety_visibility") + " SET status='restored'")
			check("restored", nil)
			if _, err := a.Restrict(ctx, hash, 2, blockedState); err != nil {
				t.Fatal(err)
			}
			check("blocked hash", ErrRestricted)
			if _, err := a.Restrict(ctx, hash, 3, approvedState); err != nil {
				t.Fatal(err)
			}
			check("unblocked", nil)
			exec("INSERT INTO "+a.table("tombstones")+"(hash,revision) VALUES($1,4)", hash)
			check("tombstone alone", ErrRestricted)
			if _, err := a.Restrict(ctx, hash, 4, deletedState); err != nil {
				t.Fatal(err)
			}
			check("deleted hash", ErrRestricted)
		})
	}
}
