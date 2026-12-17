package rest

import (
	"bytes"
	"encoding/json"
	"net/http"
	"strings"

	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/store"
)

// Search and discovery include upstream documents. Match only structured address
// fields on list entries, never free text or an individual resource.
func excluded(item map[string]any, v store.Visibility) bool {
	for key, value := range item {
		address, ok := value.(string)
		if !ok {
			continue
		}
		switch key {
		case "poolAddress", "tokenAddress", "pool", "token", "pool_address", "token_address", "coinAddress":
			if v.Coins[strings.ToLower(address)] {
				return true
			}
		case "wallet", "walletAddress", "authorWallet", "creatorWallet", "trader", "author", "creator", "holderAddress", "traderAddress":
			if v.Accounts[strings.ToLower(address)] {
				return true
			}
		}
	}
	return false
}

func filterLists(value any, v store.Visibility) any {
	switch node := value.(type) {
	case []any:
		out := node[:0]
		for _, item := range node {
			if row, ok := item.(map[string]any); ok {
				if excluded(row, v) {
					continue
				}
				if _, ranked := row["rank"].(json.Number); ranked {
					row["rank"] = len(out) + 1
				}
			}
			out = append(out, filterLists(item, v))
		}
		return out
	case map[string]any:
		for k, child := range node {
			node[k] = filterLists(child, v)
		}
	}
	return value
}

type listResponse struct {
	http.ResponseWriter
	status int
	body   bytes.Buffer
}

func (w *listResponse) WriteHeader(status int) {
	if w.status == 0 {
		w.status = status
	}
}
func (w *listResponse) Write(p []byte) (int, error) { w.WriteHeader(200); return w.body.Write(p) }

func PublicLists(v store.Visibility) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		if len(v.Coins)+len(v.Accounts) == 0 {
			return next
		}
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			r = r.WithContext(store.WithVisibility(r.Context(), v))
			path := r.URL.Path
			category, leaderboard := strings.CutPrefix(path, "/v2/leaderboards/")
			top := (leaderboard && !strings.Contains(category, "/")) || strings.HasPrefix(path, "/v2/discovery/leaderboards") || strings.HasSuffix(path, "/standings")
			if r.Method != "GET" || !(top || path == "/v2/search" || path == "/v2/search/expanded" || path == "/v2/discovery/feed" || path == "/v2/discovery/callouts" || path == "/v2/snapshots" || strings.HasPrefix(path, "/v2/rankings/") || path == "/v2/pools" || path == "/v2/holder-rewards/pools" || strings.HasSuffix(path, "/holders")) {
				next.ServeHTTP(w, r)
				return
			}
			r.Header.Del("Accept-Encoding")
			out := &listResponse{ResponseWriter: w}
			next.ServeHTTP(out, r)
			if out.status != 200 {
				if out.status != 0 {
					w.WriteHeader(out.status)
				}
				_, _ = w.Write(out.body.Bytes())
				return
			}
			w.Header().Del("Content-Length")
			w.Header().Del("ETag")
			var doc any
			dec := json.NewDecoder(&out.body)
			dec.UseNumber()
			if dec.Decode(&doc) != nil {
				http.Error(w, "Invalid list response", 502)
				return
			}
			_ = json.NewEncoder(w).Encode(filterLists(doc, v))
		})
	}
}

func PublicCoinExclusions(v store.Visibility) http.HandlerFunc {
	coins := make([]string, 0, len(v.Coins))
	for address := range v.Coins {
		coins = append(coins, address)
	}
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(coins)
	}
}
