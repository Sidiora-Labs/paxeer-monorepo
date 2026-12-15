package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	metadata "github.com/Sidiora-Technologies/KindleLaunch/media/metadata/pkg/types"
	v2 "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
)

func capture[T any](t *testing.T, name string) T {
	t.Helper()
	b, err := os.ReadFile("testdata/" + name + ".json")
	if err != nil {
		t.Fatal(err)
	}
	var record struct {
		Body   T
		Status int
	}
	if err = json.Unmarshal(b, &record); err != nil || record.Status != 200 {
		t.Fatalf("capture %s: %v", name, err)
	}
	return record.Body
}

type replay struct {
	list  v2.PoolListResponse
	stats v2.StatsBatchResponse
	names map[string]metadata.PublicMetadata
}

func recorded(t *testing.T) replay {
	r := replay{list: capture[v2.PoolListResponse](t, "v2_pools_sort_new_limit_100"), stats: capture[v2.StatsBatchResponse](t, "v2_pools_stats_batch"), names: map[string]metadata.PublicMetadata{}}
	token := capture[v2.MetadataGetResponse](t, "v2_tokens_0x_3797_metadata_1").Data.Token
	// The metadata capture abbreviates this address. Build the legacy batch
	// representation with the real name/ticker and a synthetic public logo.
	for _, p := range r.list.Data.Items {
		name, symbol := token.Name, token.Symbol
		if !strings.HasSuffix(p.TokenAddress, "3797") {
			name, symbol = "Example", "EX"
		}
		logo := "https://media.example/logo/" + p.TokenAddress + ".png"
		r.names[p.TokenAddress] = metadata.PublicMetadata{TokenAddress: p.TokenAddress, PoolAddress: &p.PoolAddress, Name: &name, Symbol: &symbol, Images: metadata.Images{Logo: &logo}}
	}
	return r
}

func (r replay) ServeHTTP(w http.ResponseWriter, req *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	out := json.NewEncoder(w)
	switch req.Method + " " + req.URL.Path {
	case "GET /v2/pools":
		if req.URL.Query().Get("sort") != "new" {
			w.WriteHeader(400)
			return
		}
		out.Encode(r.list)
	case "GET /metadata/batch":
		names := map[string]metadata.PublicMetadata{}
		for _, token := range strings.Split(req.URL.Query().Get("addresses"), ",") {
			if m, ok := r.names[token]; ok {
				names[token] = m
			}
		}
		out.Encode(names)
	case "POST /v2/pools/stats:batch":
		var input v2.StatsBatchRequest
		if json.NewDecoder(req.Body).Decode(&input) != nil || len(input.PoolAddresses) == 0 || len(input.PoolAddresses) > 50 {
			w.WriteHeader(400)
			return
		}
		stats := r.stats
		stats.Data.Items = []v2.PoolStats{}
		for _, s := range r.stats.Data.Items {
			if slices.Contains(input.PoolAddresses, s.PoolAddress) {
				stats.Data.Items = append(stats.Data.Items, s)
			}
		}
		slices.Reverse(stats.Data.Items)
		out.Encode(stats)
	default:
		w.WriteHeader(404)
	}
}

func TestReplay(t *testing.T) {
	r := recorded(t)
	srv := httptest.NewServer(r)
	defer srv.Close()
	l := link{config: config{api: srv.URL, metadata: srv.URL}}
	var n counts
	quotes, err := l.snapshot(t.Context(), &n)
	if err != nil || len(quotes) != 11 || n.Read != 11 {
		t.Fatalf("%+v %v", n, err)
	}
	if q := quotes[9]; q.Name != "Launch Test" || q.Symbol != "LTEST" || q.Price != "0.000011748967557044" || q.Cap != "11748.967557" || q.Volume != "3849.765595" {
		t.Fatalf("%+v", q)
	}
	if quotes[6].Volume != "0.000000" {
		t.Fatal("lost zero volume")
	}
}

func TestPagination(t *testing.T) {
	r := recorded(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if req.URL.Path != "/v2/pools" {
			r.ServeHTTP(w, req)
			return
		}
		page := r.list
		cursor := "a+b/c="
		if req.URL.Query().Get("cursor") == cursor {
			page.Data.Items = page.Data.Items[5:]
		} else {
			page.Data.Items = page.Data.Items[:5]
			page.NextCursor = &cursor
		}
		json.NewEncoder(w).Encode(page)
	}))
	defer srv.Close()
	l := link{config: config{api: srv.URL, metadata: srv.URL}}
	rows, err := l.snapshot(t.Context(), &counts{})
	if err != nil || len(rows) != 11 {
		t.Fatal(len(rows), err)
	}
}

func TestInvalidSources(t *testing.T) {
	for _, name := range []string{"cursor-loop", "wrong-chain", "duplicate", "mismatched-token", "quarantined", "mismatched-pool"} {
		t.Run(name, func(t *testing.T) {
			r := recorded(t)
			token := r.list.Data.Items[0].TokenAddress
			m := r.names[token]
			switch name {
			case "cursor-loop":
				r.list.NextCursor = &name
			case "wrong-chain":
				r.list.Data.Items[0].ChainId = "1"
			case "duplicate":
				r.list.Data.Items[1] = r.list.Data.Items[0]
			case "mismatched-token":
				m.TokenAddress = ""
				r.names[token] = m
			case "mismatched-pool":
				m.PoolAddress = &token
				r.names[token] = m
			case "quarantined":
				r.stats.Quality = "quarantined"
			}
			srv := httptest.NewServer(r)
			defer srv.Close()
			l := link{config: config{api: srv.URL, metadata: srv.URL}}
			if _, err := l.snapshot(t.Context(), &counts{}); err != errData {
				t.Fatal(err)
			}
		})
	}
}

func TestScale(t *testing.T) {
	for _, bad := range []string{"", "1.3", "-1", "NaN", "1e10", "00", strings.Repeat("1", 79)} {
		if scale(bad, 6) != "" {
			t.Fatal(bad)
		}
	}
	if scale("1", 18) != "0.000000000000000001" || scale("99999999999999999999", 6) != "99999999999999.999999" {
		t.Fatal("precision loss")
	}
}

func TestSettings(t *testing.T) {
	t.Setenv("API_URL", "https://api.example/")
	t.Setenv("EXPLORER_DATABASE_URL", "postgres://localhost/test")
	for _, key := range []string{"METADATA_URL", "PORT", "INTERVAL", "DENY_LIST", "DRY_RUN"} {
		t.Setenv(key, "")
	}
	cfg, err := settings()
	if err != nil || !cfg.dry || cfg.interval != time.Minute || cfg.api != cfg.metadata {
		t.Fatal("unsafe defaults", err)
	}
	t.Setenv("DRY_RUN", "false")
	if _, err := settings(); err == nil {
		t.Fatal("missing deny list")
	}
	t.Setenv("DENY_LIST", "0x"+strings.Repeat("A", 40))
	cfg, err = settings()
	if err != nil || !cfg.deny["0x"+strings.Repeat("a", 40)] {
		t.Fatal("deny list", err)
	}
	for key, value := range map[string]string{"PORT": "0", "INTERVAL": "-1s", "API_URL": "http://example.org", "DENY_LIST": "invalid", "DRY_RUN": "maybe"} {
		t.Run(key, func(t *testing.T) {
			t.Setenv(key, value)
			if _, err := settings(); err == nil {
				t.Fatal(fmt.Sprintf("accepted %s", key))
			}
		})
	}
}
