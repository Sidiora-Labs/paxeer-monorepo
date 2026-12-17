package rest

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/store"
)

func TestPublicLists(t *testing.T) {
	const coin = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	const wallet = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	v := store.Visibility{Coins: map[string]bool{coin: true}, Accounts: map[string]bool{wallet: true}}
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":{"snapshot":{"items":[{"rank":1,"poolAddress":"` + coin + `"},{"rank":2,"wallet":"` + wallet + `"},{"rank":3,"label":"visible"}]}}}`))
	})
	for _, path := range []string{"/v2/pools", "/v2/search", "/v2/search/expanded", "/v2/rankings/new", "/v2/holder-rewards/pools", "/v2/discovery/leaderboards", "/v2/snapshots", "/v2/pools/" + coin} {
		w := httptest.NewRecorder()
		PublicLists(v)(next).ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		got := w.Body.String()
		if strings.Contains(got, coin) != (path == "/v2/pools/"+coin) || strings.Contains(got, wallet) == (path == "/v2/discovery/leaderboards") || !strings.Contains(got, "visible") {
			t.Errorf("%s: %s", path, got)
		}
	}
	var st *store.Store
	empty, err := st.PublicVisibility(context.Background(), "")
	if err != nil || len(empty.Accounts)+len(empty.Coins) != 0 {
		t.Fatal("expected empty defaults")
	}
	if _, err = st.PublicVisibility(context.Background(), `{"accounts":["bad"]}`); err == nil {
		t.Fatal("invalid configuration accepted")
	}
}
