package storage

import (
	"errors"
	"os"
	"strings"
	"testing"
)

func TestAccountDeliveryAuthority(t *testing.T) {
	a, ctx := connectedAuthority(t)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := a.Pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	ddl, err := os.ReadFile("account_delivery.sql")
	if err != nil {
		t.Fatal(err)
	}
	// Install the rollout view over the service-owned tables in isolated schemas.
	accounts := a.metadata("account_assets_v2")
	profiles := a.metadata("profiles")
	exec("CREATE TABLE " + profiles + " (wallet text PRIMARY KEY, profile jsonb, deleted boolean DEFAULT false)")
	schema, err := os.ReadFile("../../../../../migrations/390001.sql")
	if err != nil {
		t.Fatal(err)
	}
	for _, line := range strings.Split(string(schema), "\n") {
		if strings.HasPrefix(line, `CREATE TABLE "metadata"."account_assets_v2"`) {
			exec(strings.ReplaceAll(line, `"metadata"."account_assets_v2"`, accounts))
		}
	}
	view, _, _ := strings.Cut(string(ddl), "GRANT SELECT")
	exec(strings.NewReplacer("metadata.account_assets_v2", accounts, "metadata.account_delivery_v2", a.accountDelivery(), "users.account_profiles_v1", profiles).Replace(view))
	id := "6f1c2a0e-8a4b-4f43-9a51-5f3c1d7e9b20"
	owner := "0x" + strings.Repeat("a", 40)
	key := "approved/account/" + owner + "/" + id + "/512/" + strings.Repeat("b", 64) + ".png"
	hash := strings.Repeat("c", 64)
	exec("INSERT INTO "+accounts+`(id,owner_wallet,hash,size,mime,width,height,state,variants,scanner_engine,scanner_revision)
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
	exec("INSERT INTO "+profiles+"(wallet,profile) VALUES($1,jsonb_build_object('avatarAssetId',$2::text,'updatedAt',clock_timestamp()))", owner, id)
	check(key, nil)
	exec("UPDATE " + profiles + " SET profile=profile-'avatarAssetId'")
	check(key, ErrRestricted)
	exec("UPDATE "+profiles+" SET profile=profile||jsonb_build_object('bannerAssetId',$1::text)", id)
	check(key, nil)
	exec("UPDATE " + accounts + " SET blocked=true")
	check(key, ErrRestricted)
	exec("UPDATE " + accounts + " SET blocked=false,scanner_revision=''")
	check(key, ErrRestricted)
	exec("UPDATE " + accounts + " SET scanner_revision='1'")
	exec("UPDATE " + a.table("restrictions") + " SET state='blocked'")
	check(key, ErrRestricted)
	exec("UPDATE " + a.table("restrictions") + " SET state='approved'")
	exec("INSERT INTO "+a.table("tombstones")+"(hash,revision) VALUES($1,2)", hash)
	check(key, ErrRestricted)
	exec("DELETE FROM " + a.table("tombstones"))
	exec("UPDATE " + accounts + " SET state='DELETED'")
	check(key, ErrRestricted)
}
