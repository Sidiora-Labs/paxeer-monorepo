package l17

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// An enrolled owner whose first snapshot is still being built reads a pending
// portfolio (200, empty positions), not NOT_FOUND. Visitors also get
// a pending answer for a wallet without a snapshot, and the first committed snapshot
// replaces the pending answer.
func TestPortfolioPendingForEnrolledOwnerWithoutSnapshot(t *testing.T) {
	repository := phase2Repository(t)
	authority, principal := portfolioIdentity(t)
	service := Service{Repository: repository, Authority: authority, CursorKey: []byte(strings.Repeat("p", 32))}
	router := publicPortfolioRouter(service)

	response := portfolioRequest(t, router, http.MethodGet, "/v3/me/portfolio?limit=50", nil, http.StatusOK)
	if got := response.Header().Get("Cache-Control"); got != "private, no-store" {
		t.Fatalf("cache-control=%q", got)
	}
	var body struct {
		Version int `json:"version"`
		Data    struct {
			Summary   map[string]json.RawMessage `json:"summary"`
			Positions []json.RawMessage          `json:"positions"`
			Next      *string                    `json:"next"`
		} `json:"data"`
		PositionErrors map[string][]string `json:"positionErrors"`
		QuoteAsset     string              `json:"quoteAsset"`
		Decimals       int                 `json:"decimals"`
		Algorithm      string              `json:"algorithm"`
	}
	raw := response.Body.Bytes()
	if err := json.Unmarshal(raw, &body); err != nil {
		t.Fatal(err, string(raw))
	}
	if body.Version != 3 || body.QuoteAsset != symbolUSDL || body.Decimals != 6 || body.Algorithm != Algorithm || body.PositionErrors == nil || len(body.PositionErrors) != 0 {
		t.Fatalf("pending envelope: %s", raw)
	}
	if body.Data.Positions == nil || len(body.Data.Positions) != 0 || body.Data.Next != nil || !strings.Contains(string(raw), `"positions":[]`) {
		t.Fatalf("pending positions must be an empty list: %s", raw)
	}
	text := func(name string) string {
		var value string
		if err := json.Unmarshal(body.Data.Summary[name], &value); err != nil {
			t.Fatalf("summary.%s: %v in %s", name, err, raw)
		}
		return value
	}
	if text("wallet") != principal.Wallet || text("basisQuality") != "pending" || text("pricingQuality") != "pending" || text("pricedSubtotalUsdlRaw") != "0" || text("knownRealizedSubtotalUsdlRaw") != "0" || text("snapshotId") != "" {
		t.Fatalf("pending summary: %s", raw)
	}
	for _, name := range []string{"completeValueUsdlRaw", "realizedPnlRaw"} {
		if string(body.Data.Summary[name]) != "null" {
			t.Fatalf("summary.%s must be unknown while pending: %s", name, raw)
		}
	}
	var watermark Watermark
	if err := json.Unmarshal(body.Data.Summary["watermark"], &watermark); err != nil || watermark.ChainID != "125" || watermark.ProjectionRevision != "0" || watermark.Integrity != "pending" {
		t.Fatal("pending watermark", watermark, err)
	}

	// Public reads use the same pending envelope without enrollment.
	visitor := httptest.NewRecorder()
	router.ServeHTTP(visitor, httptest.NewRequest(http.MethodGet, "/v3/wallets/"+principal.Wallet+"/portfolio", nil))
	var pending PortfolioResponse
	if err := json.Unmarshal(visitor.Body.Bytes(), &pending); err != nil || visitor.Code != http.StatusOK || pending.Page.Summary.PricingQuality != "pending" || pending.Page.Positions == nil {
		t.Fatal(visitor.Code, visitor.Body.String(), err)
	}

	// The first committed snapshot replaces the pending answer at once.
	summary := phase2Commit(t, repository, "pending-first-build", "1", 2)
	built := portfolioRequest(t, router, http.MethodGet, "/v3/me/portfolio?limit=50", nil, http.StatusOK)
	var page PortfolioResponse
	if err := json.Unmarshal(built.Body.Bytes(), &page); err != nil || page.Page.Summary.SnapshotID != summary.SnapshotID || len(page.Page.Positions) != 2 || page.Page.Summary.BasisQuality == "pending" {
		t.Fatal("built portfolio", built.Body.String(), err)
	}
}

func TestBusyFirstLivePageIsPending(t *testing.T) {
	repository := phase2Repository(t)
	authority, principal := portfolioIdentity(t)
	admission, _ := NewAdmission(1, 1)
	repository.ReadAdmission = admission
	release, err := admission.Acquire(t.Context(), principal.Wallet)
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	router := publicPortfolioRouter(Service{Repository: repository, Authority: authority, TransferHoldings: true, CursorKey: []byte(strings.Repeat("p", 32))})
	out := portfolioRequest(t, router, http.MethodGet, "/v3/me/portfolio", nil, http.StatusOK)
	var result PortfolioResponse
	if err = json.Unmarshal(out.Body.Bytes(), &result); err != nil || result.Page.Summary.BasisQuality != "pending" || result.Page.Summary.CompleteValueUsdlRaw != nil {
		t.Fatal(err, out.Body.String())
	}
	portfolioRequest(t, router, http.MethodGet, "/v3/me/portfolio?limit=999", nil, http.StatusBadRequest)
}
