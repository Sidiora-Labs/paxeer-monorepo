package storage

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestAccountDeliveryAuthority(t *testing.T) {
	ctx := context.Background()
	// A release check can target a disposable database built by launchpad-schema.
	// Otherwise use the same isolated migration bootstrap as the other role tests.
	adminDSN := os.Getenv("GATEWAY_TEST_MIGRATED_ADMIN_DSN")
	runtimeDSN, role := adminDSN, "identity_runtime"
	if adminDSN == "" {
		coordinator := os.Getenv("COORDINATOR_TEST_POSTGRES_DSN")
		if coordinator == "" {
			t.Skip("requires COORDINATOR_TEST_POSTGRES_DSN or GATEWAY_TEST_MIGRATED_ADMIN_DSN")
		}
		db := coordinatortest.Bootstrap(t, coordinator, role)
		runtime := db.Runtimes[role]
		adminDSN, runtimeDSN, role = db.AdminDSN, runtime.DSN, runtime.Role
	}
	admin, err := pgxpool.New(ctx, adminDSN)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(admin.Close)
	config, err := pgxpool.ParseConfig(runtimeDSN)
	if err != nil {
		t.Fatal(err)
	}
	config.ConnConfig.RuntimeParams["role"] = role
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	var current string
	if err := pool.QueryRow(ctx, "SELECT current_user").Scan(&current); err != nil || current != role {
		t.Fatalf("runtime role = %q, want %q: %v", current, role, err)
	}
	t.Logf("delivery role = %s", current)
	a, err := NewConnectedAuthority(pool, "gateway", "metadata", "chat")
	if err != nil {
		t.Fatal(err)
	}
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := admin.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	id := uuid.NewString()
	hash := strings.ReplaceAll(uuid.NewString()+uuid.NewString(), "-", "")
	owner := "0x" + hash[:40]
	key := "approved/account/" + owner + "/" + id + "/512/" + strings.Repeat("b", 64) + ".png"
	t.Cleanup(func() {
		exec("DELETE FROM gateway.tombstones WHERE hash=$1", hash)
		exec("DELETE FROM gateway.lineage WHERE hash=$1", hash)
		exec("DELETE FROM gateway.restrictions WHERE hash=$1", hash)
		exec("DELETE FROM users.account_state WHERE wallet=$1", owner)
		exec("DELETE FROM metadata.account_assets_v2 WHERE id=$1", id)
	})
	exec(`INSERT INTO metadata.account_assets_v2(id,owner_wallet,hash,size,mime,width,height,state,variants,scanner_engine,scanner_revision)
 VALUES($1,$2,$3,128,'image/png',32,32,'APPROVED',jsonb_build_object('512',$4::text),'scan','1')`, id, owner, hash, key)
	check := func(k string, want error) {
		t.Helper()
		if e := a.Allowed(ctx, k); !errors.Is(e, want) {
			t.Fatalf("Allowed(%q) = %v, want %v", k, e, want)
		}
	}
	check(key, nil)
	check(strings.Replace(key, "512/", "256/", 1), ErrRestricted)
	check(strings.Replace(key, owner, "0x"+strings.Repeat("d", 40), 1), ErrRestricted)
	check(strings.Replace(key, "bbbb", "aaaa", 1), ErrRestricted)
	exec(`INSERT INTO users.account_state(account_id,wallet,profile,preferences)
 VALUES(gen_random_uuid(),$1,jsonb_build_object('avatarAssetId',$2::text,'updatedAt',clock_timestamp()),'{}')`, owner, id)
	check(key, nil)
	exec("UPDATE users.account_state SET profile=profile-'avatarAssetId' WHERE wallet=$1", owner)
	check(key, ErrRestricted)
	exec("UPDATE users.account_state SET profile=profile||jsonb_build_object('bannerAssetId',$2::text) WHERE wallet=$1", owner, id)
	check(key, nil)
	exec("UPDATE users.account_state SET deleted=true WHERE wallet=$1", owner)
	check(key, ErrRestricted)
	exec("UPDATE users.account_state SET deleted=false WHERE wallet=$1", owner)
	exec("UPDATE metadata.account_assets_v2 SET blocked=true WHERE id=$1", id)
	check(key, ErrRestricted)
	exec("UPDATE metadata.account_assets_v2 SET blocked=false,scanner_revision='' WHERE id=$1", id)
	check(key, ErrRestricted)
	exec("UPDATE metadata.account_assets_v2 SET scanner_revision='1' WHERE id=$1", id)
	exec("UPDATE gateway.restrictions SET state='blocked',initial_visibility=false WHERE hash=$1", hash)
	check(key, ErrRestricted)
	exec("UPDATE gateway.restrictions SET state='approved' WHERE hash=$1", hash)
	check(key, nil)
	exec("INSERT INTO gateway.tombstones(hash,revision) VALUES($1,2)", hash)
	check(key, ErrRestricted)
	exec("DELETE FROM gateway.tombstones WHERE hash=$1", hash)
	exec("UPDATE metadata.account_assets_v2 SET state='DELETED' WHERE id=$1", id)
	check(key, ErrRestricted)
}
