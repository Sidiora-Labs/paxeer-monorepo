package httpapi

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/engine"
	v2 "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
)

// Use the original whole-page schema as the error oracle. Keep the same
// CanonicalCandleClient scope and ordering checks on both sides.
func TestHistoryValidationParity(t *testing.T) {
	for _, model := range []string{engine.LegacySeriesAlgorithm, engine.SeriesAlgorithm} {
		t.Run(model, func(t *testing.T) {
			page := historyFixture(t, model, 2, 60, "1m")
			wire := untradedHistoryWire(t, page)
			var decoded v2.CandlesResponse
			if !canonicalPage(string(wire), &decoded) || !reflect.DeepEqual(page, decoded) {
				t.Fatal("canonical page did not round trip")
			}
			ext := bytes.ReplaceAll(wire, []byte(`"volumeUsdlRaw":"`+string(page.Data.Items[0].VolumeUsdlRaw)+`"}`), []byte(`"volumeUsdlRaw":"`+string(page.Data.Items[0].VolumeUsdlRaw)+`","algorithmVersion":"v","sourceWatermarkHeight":"1","intervalEnd":"end","completenessStatus":"complete","provenance":"actual_trade","displayRevision":"1","unknownActorTradeCount":"0","actorSemantics":"canonical_swap_actor_v1"}`))
			if bytes.Equal(ext, wire) || !canonicalPage(string(ext), &decoded) || !reflect.DeepEqual(page, decoded) {
				t.Fatal("canonical series extensions")
			}
			check := func(name string, raw []byte, want string) {
				t.Helper()
				t.Run(name, func(t *testing.T) {
					if want == "" {
						err := v2.ValidateJSON("CandlesResponse", raw)
						if err == nil {
							t.Fatal("bad fixture passed schema")
						}
						want = "invalid frozen chart upstream response: " + err.Error()
					}
					origin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write(raw) }))
					defer origin.Close()
					_, err := (CanonicalCandleClient{Endpoint: origin.URL}).Read(t.Context(), HistoryRequest{Symbol: udfPool, Timeframe: "1m", From: coldStart, To: coldStart + 120})
					if err == nil || err.Error() != want {
						t.Fatalf("got %v, want %s", err, want)
					}
				})
			}
			var root map[string]any
			if err := json.Unmarshal(wire, &root); err != nil {
				t.Fatal(err)
			}
			// Every property of the generated DTOs on this page is required, even
			// when nullable. Visit all nested objects on the first candle.
			var visit func(string, map[string]any)
			visit = func(path string, obj map[string]any) {
				for key, val := range obj {
					name := path + "." + key
					delete(obj, key)
					missing, _ := json.Marshal(root)
					check("missing"+name, missing, "")
					obj[key] = 9999
					wrong, _ := json.Marshal(root)
					check("wrong-type"+name, wrong, "")
					obj[key] = val
					if child, ok := val.(map[string]any); ok {
						visit(name, child)
					}
					if key == "items" {
						visit(name, val.([]any)[0].(map[string]any))
					}
				}
			}
			visit("", root)
			check("truncated", wire[:len(wire)-1], "")
			check("model", bytes.Replace(wire, []byte(model), []byte("other"), 1), "canonical candle scope mismatch")
			check("order", bytes.Replace(wire, []byte(page.Data.Items[1].Start), []byte(page.Data.Items[0].Start), -1), "canonical history order mismatch")
			for _, tc := range []struct{ key, value string }{
				{"synthetic", "true"}, {"revision", `"0"`}, {"trades", `"01"`}, {"height", `"` + strings.Repeat("9", 78) + `"`}, {"denominator", `"0"`}, {"decimals", "256"}, {"blockHash", `"bad"`}, {"amountBasis", `"unknown"`}, {"sourceReference", `""`}, {"observedAt", `"2026-02-29T01:01:01.000Z"`},
			} {
				marker := []byte(fmt.Sprintf(`"%s":`, tc.key))
				i := bytes.Index(wire, marker) + len(marker)
				var old json.RawMessage
				if err := json.NewDecoder(bytes.NewReader(wire[i:])).Decode(&old); err != nil {
					t.Fatal(err)
				}
				check("invalid-"+tc.key, []byte(string(wire[:i])+tc.value+string(wire[i+len(old):])), "")
			}
		})
	}
}
