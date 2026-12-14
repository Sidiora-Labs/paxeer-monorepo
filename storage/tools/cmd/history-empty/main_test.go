package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types/kv"
	"github.com/stretchr/testify/require"
)

func TestScanEmptyMembership(t *testing.T) {
	serve := func(height string, pairs ...kv.Pair) string {
		data, err := (&kv.Pairs{Pairs: pairs}).Marshal()
		require.NoError(t, err)
		s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var req struct{ Params map[string]any }
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				t.Error(err)
				return
			}
			if _, bounded := req.Params["data"]; bounded {
				t.Error("unbounded scan must omit the data parameter")
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"result": map[string]any{"response": map[string]any{"height": height, "value": data}}})
		}))
		t.Cleanup(s.Close)
		return s.URL
	}
	empty := kv.Pair{Key: []byte{0}}
	ref := serve("1", empty)
	n, err := scan(serve("1", empty), ref, "distribution", nil, 1, 1)
	require.NoError(t, err)
	require.Zero(t, n)
	n, err = scan(serve("1"), ref, "distribution", nil, 1, 1)
	require.NoError(t, err)
	require.Equal(t, 1, n)
	_, err = scan(serve("2"), ref, "distribution", nil, 1, 1)
	require.Error(t, err)
}
