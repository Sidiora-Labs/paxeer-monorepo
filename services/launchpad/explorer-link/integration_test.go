package main

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	metadata "github.com/Sidiora-Technologies/KindleLaunch/media/metadata/pkg/types"
	v2 "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
	"github.com/jackc/pgx/v5"
)

const schema = `
CREATE ROLE guest LOGIN;
CREATE TABLE public.address_tags (
 id serial PRIMARY KEY, label varchar NOT NULL UNIQUE, display_name varchar, inserted_at timestamp NOT NULL, updated_at timestamp NOT NULL
);
CREATE TABLE public.address_to_tags (
 id serial PRIMARY KEY, address_hash bytea NOT NULL, tag_id integer NOT NULL REFERENCES public.address_tags(id),
 inserted_at timestamp NOT NULL, updated_at timestamp NOT NULL, UNIQUE(address_hash, tag_id)
);
CREATE TABLE public.tokens (
 name text, symbol text, total_supply numeric, decimals numeric, type varchar NOT NULL,
 cataloged boolean, contract_address_hash bytea PRIMARY KEY, inserted_at timestamp NOT NULL,
 updated_at timestamp NOT NULL, holder_count integer, skip_metadata boolean, fiat_value numeric,
 circulating_market_cap numeric, total_supply_updated_at_block bigint, icon_url text,
 is_verified_via_admin_panel boolean, volume_24h numeric, metadata_updated_at timestamp, transfer_count integer
);`

// Never take a DSN from the caller. Only run against our own socket-only cluster.
func postgres(t *testing.T) (*sql.DB, string) {
	t.Helper()
	bin := os.Getenv("PG18_BIN")
	if bin == "" {
		bin = "/usr/lib/postgresql/18/bin"
	}
	if _, err := os.Stat(filepath.Join(bin, "initdb")); err != nil || os.Geteuid() == 0 {
		t.Skip("requires PostgreSQL 18 binaries and a non-root user")
	}
	dir, err := os.MkdirTemp("", "link-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	run := func(cmd string, args ...string) {
		c := exec.Command(filepath.Join(bin, cmd), args...)
		c.Dir = dir
		c.Env = []string{"LC_ALL=C", "PATH=" + bin + ":/usr/bin:/bin"}
		if b, e := c.CombinedOutput(); e != nil {
			t.Fatalf("%s: %s %v", cmd, b, e)
		}
	}
	run("initdb", "-D", "data", "-U", "owner", "--no-locale", "-E", "UTF8", "-A", "trust")
	run("pg_ctl", "-D", "data", "-l", "server.log", "-o", "-k "+dir+" -c listen_addresses='' -p 56749", "start")
	t.Cleanup(func() { run("pg_ctl", "-D", "data", "-m", "fast", "stop") })
	dsn := "host=" + dir + " port=56749 dbname=postgres sslmode=disable user="
	cfg, err := pgx.ParseConfig(dsn + "owner")
	if err != nil {
		t.Fatal(err)
	}
	db := database(cfg)
	t.Cleanup(func() { db.Close() })
	if _, err = db.Exec(schema); err != nil {
		t.Fatal(err)
	}
	grants, err := filepath.Abs("grants.sql")
	if err != nil {
		t.Fatal(err)
	}
	run("psql", "-X", "-v", "ON_ERROR_STOP=1", "-v", "role=guest", "-d", dsn+"owner", "-f", grants)
	return db, dsn + "guest"
}

func TestPostgres(t *testing.T) {
	db, dsn := postgres(t)
	r := recorded(t)
	pools := r.list.Data.Items
	first, second, denied := pools[0].TokenAddress, pools[1].TokenAddress, pools[2].TokenAddress
	foreign := "0x" + strings.Repeat("9", 40)
	seed := func(token string) {
		_, err := db.Exec(`INSERT INTO public.tokens(contract_address_hash,type,inserted_at,updated_at,decimals,holder_count,cataloged,symbol)
 VALUES(decode($1,'hex'),'ERC-20',now(),now(),6,7,true,'')`, token[2:])
		if err != nil {
			t.Fatal(err)
		}
	}
	for _, p := range pools[:10] {
		seed(p.TokenAddress)
	}
	seed(foreign)
	names := capture[map[string]metadata.PublicMetadata](t, "metadata_batch")
	var extra []string
	for token := range names {
		if !slices.ContainsFunc(pools, func(p v2.Pool) bool { return p.TokenAddress == token }) {
			seed(token)
			extra = append(extra, token)
		}
	}
	if _, err := db.Exec(`UPDATE public.tokens SET name='Original',symbol='OLD',icon_url='https://example.org/existing' WHERE contract_address_hash=decode($1,'hex')`, second[2:]); err != nil {
		t.Fatal(err)
	}
	state := func(token string) string {
		var s string
		err := db.QueryRow(`SELECT string_agg(t.xmin::text || to_jsonb(t)::text, ',' ORDER BY contract_address_hash)
 FROM public.tokens t WHERE $1::text='' OR contract_address_hash=decode(substr($1,3),'hex')`, token).Scan(&s)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	extraBefore := state(extra[0]) + state(extra[1])
	before, denyBefore, otherBefore := state(""), state(denied), state(foreign)
	srv := httptest.NewServer(r)
	defer srv.Close()
	t.Setenv("EXPLORER_DATABASE_URL", dsn)
	t.Setenv("API_URL", srv.URL)
	t.Setenv("METADATA_URL", srv.URL)
	t.Setenv("DENY_LIST", denied)
	t.Setenv("DRY_RUN", "true")
	t.Setenv("INTERVAL", "60s")
	t.Setenv("PORT", "8080")
	c, err := settings()
	if err != nil {
		t.Fatal(err)
	}
	l := link{config: c, db: database(c.db)}
	defer l.db.Close()
	var role, statement, lock string
	if err = l.db.QueryRow("SELECT current_user,current_setting('statement_timeout'),current_setting('lock_timeout')").Scan(&role, &statement, &lock); err != nil || role != "guest" || statement != "2s" || lock != "150ms" || l.db.Stats().MaxOpenConnections != 1 {
		t.Fatal(role, statement, lock, err)
	}
	for _, stmt := range []string{"SELECT holder_count FROM public.tokens", "UPDATE public.tokens SET updated_at=now() WHERE false", "DELETE FROM public.tokens WHERE false", "INSERT INTO public.tokens DEFAULT VALUES"} {
		if _, e := l.db.Exec(stmt); e == nil || !strings.Contains(e.Error(), "42501") {
			t.Fatalf("expected permission denied: %s: %v", stmt, e)
		}
	}
	health := func(want int) {
		rec := httptest.NewRecorder()
		l.health(rec, httptest.NewRequest("GET", "/health", nil))
		if rec.Code != want {
			t.Fatalf("health %d, want %d", rec.Code, want)
		}
	}
	cycle := func(name string, want error) counts {
		t.Helper()
		start := time.Now()
		n, e := l.cycle(t.Context())
		t.Logf("%s %.2f ms %+v err=%v", name, float64(time.Since(start))/float64(time.Millisecond), n, e)
		if e != want {
			t.Fatalf("%s: got %v want %v", name, e, want)
		}
		return n
	}
	health(503)
	dry := cycle("dry", nil)
	if dry.Changed != 9 || state("") != before {
		t.Fatal("dry run")
	}
	health(200)
	old := time.Now().Add(-5*c.interval - time.Millisecond)
	l.last.Store(&old)
	health(503)
	l.dry = false
	n := cycle("first", nil)
	if n != dry || n.Found != 9 || n.FiatValue != 9 || n.CirculatingMarketCap != 9 || n.Volume24h != 9 || n.Name != 8 || n.Missing != 2 || n.IconURL != 6 || n.Symbol != 8 || n.Denied != 1 || n.Uncatalogued != 1 {
		t.Fatal(n)
	}
	health(200)
	var valid bool
	if err = db.QueryRow(`SELECT count(*)=13 AND count(fiat_value)=9 AND count(icon_url)=7
 AND bool_and(updated_at=inserted_at AND metadata_updated_at IS NULL AND holder_count=7)
 AND bool_or(contract_address_hash=decode($1,'hex') AND fiat_value=0.000013906511282243 AND circulating_market_cap=2113.924084 AND volume_24h=1848.028039 AND icon_url=$2)
 AND bool_or(contract_address_hash=decode($3,'hex') AND name='Original' AND symbol='OLD' AND icon_url='https://example.org/existing')
 AND bool_or(name='Launch Test' AND symbol='LTEST') FROM public.tokens`, first[2:], *names[first].Images.Logo, second[2:]).Scan(&valid); err != nil || !valid {
		t.Fatal("initial values", err)
	}
	stable := state("")
	if n = cycle("unchanged", nil); n.Changed != 0 || n.Unchanged != 9 || state("") != stable {
		t.Fatal("rewrote rows")
	}
	price := r.stats.Data.Items[0].SpotPriceWad.Value
	*price = "14000000000000"
	if n = cycle("price", nil); n.Changed != 1 || n.FiatValue != 1 || n.CirculatingMarketCap+n.Volume24h != 0 {
		t.Fatal("price update")
	}
	if err = db.QueryRow(`SELECT fiat_value=0.000014 FROM public.tokens WHERE contract_address_hash=decode($1,'hex')`, first[2:]).Scan(&valid); err != nil || !valid {
		t.Fatal("price", err)
	}
	stable = state("")
	for _, raw := range []v2.UInt256{"0", "-1", "140000000000001", "1"} {
		*price = raw
		if n = cycle("guard", nil); n.Invalid+n.JumpHeld != 1 || state("") != stable {
			t.Fatal("unsafe price")
		}
	}
	*price = "15000000000000"
	cap := r.stats.Data.Items[0].CirculatingMarketCapUsdlRaw
	r.stats.Data.Items[0].CirculatingMarketCapUsdlRaw = nil
	if n = cycle("missing", nil); n.Missing != 3 || state("") != stable {
		t.Fatal("missing figure")
	}
	r.stats.Data.Items[0].CirculatingMarketCapUsdlRaw = cap
	down := httptest.NewServer(r)
	down.Close()
	l.api = down.URL
	cycle("unreachable", errAPI)
	l.api = srv.URL
	if state("") != stable {
		t.Fatal("unreachable changed data")
	}
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if _, err = tx.Exec("SELECT 1 FROM public.tokens WHERE contract_address_hash=decode($1,'hex') FOR UPDATE", first[2:]); err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	n = cycle("locked", errBusy)
	if elapsed := time.Since(start); elapsed < 135*time.Millisecond || elapsed > 2*time.Second || n.Busy != 1 || n.Changed != 0 {
		t.Fatal(elapsed, n)
	}
	if err = tx.Rollback(); err != nil {
		t.Fatal(err)
	}
	if state("") != stable {
		t.Fatal("locked row changed")
	}
	seed(pools[10].TokenAddress)
	if n = cycle("retry and newly catalogued", nil); n.Changed != 2 || n.FiatValue != 2 || n.IconURL != 0 {
		t.Fatal(n)
	}
	if state(extra[0])+state(extra[1]) != extraBefore || state(denied) != denyBefore || state(foreign) != otherBefore {
		t.Fatal("protected rows changed")
	}

	t.Run("saturated ranking", func(t *testing.T) {
		more := recorded(t)
		// Move an existing pool outside the first 100 and leave its canonical metadata.
		more.list.Data.Items = more.list.Data.Items[1:]
		for i := 0; i < 90; i++ {
			p := pools[0]
			p.PoolAddress = fmt.Sprintf("0x%040x", 1000+i)
			p.TokenAddress = fmt.Sprintf("0x%040x", 2000+i)
			more.list.Data.Items = append(more.list.Data.Items, p)
			s := more.stats.Data.Items[0]
			s.PoolAddress = p.PoolAddress
			more.stats.Data.Items = append(more.stats.Data.Items, s)
		}
		api := httptest.NewServer(more)
		defer api.Close()
		l.api, l.metadata = api.URL, api.URL
		if n := cycle("overflow", nil); n.Read != 103 || n.Missing != 2 || n.Changed != 1 || n.FiatValue != 1 || n.Uncatalogued != 90 || state(foreign) != otherBefore {
			t.Fatal(n)
		}
	})
	for _, tc := range []struct {
		name   string
		prices []v2.UInt256
		write  bool
	}{
		{"ten up", []v2.UInt256{"10000", "10000"}, true},
		{"ten down", []v2.UInt256{"100", "100"}, true},
		{"hundred up", []v2.UInt256{"100000", "100000"}, true},
		{"hundred down", []v2.UInt256{"10", "10"}, true},
		{"spike returns", []v2.UInt256{"100000", "1000", "100000"}, false},
		{"restart", []v2.UInt256{"100000", "100000", "100000"}, true},
		{"factor two", []v2.UInt256{"100000", "200000"}, true},
		{"factor half", []v2.UInt256{"100000", "50000"}, true},
		{"outside band", []v2.UInt256{"100000", "200001", "200005"}, true},
		{"older position", []v2.UInt256{"100000", "100000", "100000", "100000"}, true},
		{"newer height", []v2.UInt256{"100000", "100001"}, true},
		{"zero gap", []v2.UInt256{"100000", "0", "100000"}, false},
		{"negative gap", []v2.UInt256{"100000", "-1", "100000"}, false},
		{"missing gap", []v2.UInt256{"100000", "", "100000"}, false},
		{"dry confirmation", []v2.UInt256{"100000", "100000"}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			sample := recorded(t)
			sample.list.Data.Items = sample.list.Data.Items[:1]
			sample.names = map[string]json.RawMessage{first: sample.names[first]}
			s := &sample.stats.Data.Items[0]
			api := httptest.NewServer(sample)
			defer api.Close()
			cfg := l.config
			cfg.api, cfg.metadata = api.URL, api.URL
			cfg.dry = tc.name == "dry confirmation"
			worker := &link{config: cfg, db: l.db}
			if _, err := db.Exec(`UPDATE public.tokens SET fiat_value=0.000000000000001 WHERE contract_address_hash=decode($1,'hex')`, first[2:]); err != nil {
				t.Fatal(err)
			}
			before := state("")
			for i, raw := range tc.prices {
				if i == 1 && tc.name == "restart" {
					worker = &link{config: cfg, db: l.db}
				}
				if tc.name == "older position" {
					s.SourceUpperPosition.LogIndex = []v2.UInt256{"10", "9", "9", "10"}[i]
				}
				if i == 1 && tc.name == "newer height" {
					s.SourceUpperPosition.Height = "52633963"
					s.SourceUpperPosition.LogIndex = "0"
				}
				s.SpotPriceWad.Value = &raw
				if raw == "" {
					s.SpotPriceWad.Value = nil
				}
				start := time.Now()
				n, err := worker.cycle(t.Context())
				t.Logf("cycle %d %.2f ms %+v err=%v", i+1, float64(time.Since(start))/float64(time.Millisecond), n, err)
				if raw == "" || raw == "0" || raw == "-1" {
					if err != errData || n.Invalid+n.Missing != 1 {
						t.Fatal(n, err)
					}
				} else if err != nil {
					t.Fatal(err)
				}
				if i == len(tc.prices)-1 && tc.write {
					var ok bool
					if err := db.QueryRow(`SELECT fiat_value*1e18=$2::text::numeric FROM public.tokens WHERE contract_address_hash=decode($1,'hex')`, first[2:], string(raw)).Scan(&ok); err != nil || !ok || n.JumpWritten != 1 || n.JumpHeld != 0 || n.FiatValue != 1 {
						t.Fatal(n, err)
					}
				} else {
					if state("") != before || n.JumpWritten != 0 {
						t.Fatal("unexpected write")
					}
					if err == nil && raw != "1000" {
						if cfg.dry && i == 1 {
							if n.Changed != 1 {
								t.Fatal(n)
							}
						} else if n.JumpHeld != 1 || n.Changed != 0 {
							t.Fatal(n)
						}
					}
				}
			}
		})
	}
}

// Public FLIP readings from chain 125, stats height 53240648.
func TestCoinFlip(t *testing.T) {
	const token = "0x81602dcc84bd6987d9e68e5b445e28a67584d6ba"
	const pool = "0xb30172d04acc3be49c5671a912ab84cbffbb8c78"
	const other = "0xeb5272560d247df28646abb17e9a42737eea0092"
	db, dsn := postgres(t)
	_, err := db.Exec(`INSERT INTO tokens(contract_address_hash,name,symbol,type,decimals,total_supply,holder_count,fiat_value,circulating_market_cap,volume_24h,inserted_at,updated_at)
 VALUES(decode($1,'hex'),'CoinFlip','FLIP','ERC-20',6,1000000000000000,16,0.000701155848436298,701155.848436,23838.613915,now(),now()),
 (decode($2,'hex'),'CoinFlip','FLIP','ERC-20',6,1000000000000000,4,0.00294,2940000,NULL,now(),now())`, token[2:], other[2:])
	if err != nil {
		t.Fatal(err)
	}
	r := recorded(t)
	r.list.Data.Items = r.list.Data.Items[:1]
	r.list.Data.Items[0].TokenAddress = token
	r.list.Data.Items[0].PoolAddress = pool
	r.stats.Data.Items = r.stats.Data.Items[:1]
	s := &r.stats.Data.Items[0]
	s.PoolAddress = pool
	*s.SpotPriceWad.Value = "701155848436298"
	*s.TotalSupplyValuationUsdlRaw = "701155848436"
	*s.CirculatingMarketCapUsdlRaw = "617359620844"
	s.Volume24hRaw = "23838613915"
	srv := httptest.NewServer(r)
	defer srv.Close()
	cfg, err := pgx.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	l := link{config: config{api: srv.URL, metadata: srv.URL, interval: time.Minute, dry: true}, db: database(cfg)}
	defer l.db.Close()
	for _, dry := range []bool{true, false, false} {
		l.dry = dry
		start := time.Now()
		n, err := l.cycle(t.Context())
		t.Logf("dry=%v %.2f ms %+v", dry, float64(time.Since(start))/float64(time.Millisecond), n)
		if err != nil || n.Found != 1 {
			t.Fatal(err, n)
		}
		var tags int
		if err = db.QueryRow("SELECT count(*) FROM address_to_tags").Scan(&tags); err != nil || dry && tags != 0 || !dry && tags != 2 {
			t.Fatal(err, tags)
		}
	}
	var ok bool
	err = db.QueryRow(`SELECT
 EXISTS (SELECT FROM tokens WHERE contract_address_hash=decode($1,'hex') AND fiat_value=0.000701155848436298 AND circulating_market_cap=617359.620844 AND volume_24h=23838.613915)
 AND EXISTS (SELECT FROM tokens WHERE contract_address_hash=decode($2,'hex') AND fiat_value=0.00294 AND circulating_market_cap=2940000 AND volume_24h IS NULL)
 AND EXISTS (SELECT FROM address_to_tags a JOIN address_tags t ON a.tag_id=t.id WHERE a.address_hash=decode($1,'hex') AND t.label='incipio')
 AND EXISTS (SELECT FROM address_to_tags a JOIN address_tags t ON a.tag_id=t.id WHERE a.address_hash=decode($3,'hex') AND t.label='incipio-pool')`, token[2:], other[2:], pool[2:]).Scan(&ok)
	if err != nil || !ok {
		t.Fatal(err, ok)
	}
}
