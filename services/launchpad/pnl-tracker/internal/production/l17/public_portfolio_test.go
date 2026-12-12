package l17

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/internaltest"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
)

func TestOwnerPortfolioRefusesPastExpiry(t *testing.T) {
	ctx := context.Background()
	now := time.Now().UTC()
	repository := phase2Repository(t)
	summary := phase2Commit(t, repository, "owner-ended", "1", 2)
	expirePublicPortfolio(t, repository, summary, now)
	authority, _ := portfolioIdentity(t)
	cache := RevisionCache{Client: internaltest.NewRedis(t), TTL: 10 * time.Second}
	service := Service{Repository: repository, Authority: authority, Cache: &cache, CursorKey: []byte(strings.Repeat("k", 32))}
	if _, err := service.Portfolio(ctx, wallet, "", 1, now); !errors.Is(err, ErrRestart) {
		t.Fatal(err)
	}
	if _, _, _, err := repository.Latest(ctx, wallet, now); !errors.Is(err, ErrRestart) {
		t.Fatal(err)
	}
	if _, err := repository.Page(ctx, wallet, summary.SnapshotID, -1, 1, now); !errors.Is(err, ErrRestart) {
		t.Fatal(err)
	}
	router := publicPortfolioRouter(service)
	for _, route := range []string{"/v2/me/portfolio", "/v3/me/portfolio"} {
		portfolioRequest(t, router, http.MethodGet, route, nil, http.StatusConflict)
	}
	first, err := service.PublicPortfolio(ctx, wallet, "", 1, now)
	if err != nil || first.Page.Next == "" {
		t.Fatal(first, err)
	}
	second, err := service.PublicPortfolio(ctx, wallet, first.Page.Next, 1, now)
	if err != nil || len(second.Page.Positions) != 1 {
		t.Fatal(second, err)
	}
	base, err := CacheKey(wallet, "", "1", false)
	if err != nil {
		t.Fatal(err)
	}
	keys := []string{base + ":visitor:" + summary.SnapshotID + ":-1:1", base + ":visitor:" + summary.SnapshotID + ":0:1"}
	t.Cleanup(func() {
		if err := cache.Client.Del(ctx, keys...).Err(); err != nil {
			t.Error(err)
		}
	})
	for _, key := range keys {
		if cached, found, err := cache.Get(ctx, key, now); err != nil || !found || cached.Page.Summary.SnapshotID != summary.SnapshotID {
			t.Fatal(cached, found, err)
		}
	}
	if _, err := service.Portfolio(ctx, wallet, first.Page.Next, 1, now); !errors.Is(err, ErrRestart) {
		t.Fatal("owner accepted a visitor cursor for an ended snapshot", err)
	}
	for _, route := range []string{"/v2/me/portfolio", "/v3/me/portfolio"} {
		portfolioRequest(t, router, http.MethodGet, route, nil, http.StatusConflict)
		portfolioRequest(t, router, http.MethodGet, route+"?limit=1&cursor="+first.Page.Next, nil, http.StatusConflict)
	}
	dir := t.TempDir()
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if _, err := repository.ExportJSON(ctx, dir, wallet, wallet, summary.SnapshotID, now); !errors.Is(err, ErrRestart) {
		t.Fatal("export accepted an ended snapshot", err)
	}
}

func expirePublicPortfolio(t *testing.T, repository Repository, summary Summary, now time.Time) {
	t.Helper()
	if _, err := repository.Pool.Exec(context.Background(), `UPDATE portfolio_snapshots SET expires_at=$1 WHERE id=$2`, now.Add(-time.Second), summary.SnapshotID); err != nil {
		t.Fatal(err)
	}
}

func publicPortfolioRouter(service Service) chi.Router {
	router := chi.NewRouter()
	service.RegisterHTTP(router)
	router.Get("/v3/me/portfolio", service.PortfolioV3HTTP)
	router.Get("/v3/wallets/{wallet}/portfolio", service.PublicPortfolioV3HTTP)
	return router
}

func TestPublicPortfolioPastExpiry(t *testing.T) {
	ctx := context.Background()
	now := time.Now().UTC()
	repository := phase2Repository(t)
	phase2Commit(t, repository, "public-older", "1", 1)
	summary := phase2Commit(t, repository, "public-newest", "2", 2)
	expected, err := repository.Page(ctx, wallet, summary.SnapshotID, -1, 2, now)
	if err != nil {
		t.Fatal(err)
	}
	expirePublicPortfolio(t, repository, summary, now)
	service := Service{Repository: repository, CursorKey: []byte(strings.Repeat("k", 32))}
	answer, err := service.PublicPortfolio(ctx, wallet, "", 2, now)
	if err != nil || !reflect.DeepEqual(answer.Page, expected) || answer.Page.Summary.Watermark.ObservedAt != summary.Watermark.ObservedAt || answer.Algorithm != Algorithm {
		t.Fatal(answer, err)
	}
	raw, err := json.Marshal(answer)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("Public portfolio: %s", raw)
	router := publicPortfolioRouter(service)
	for _, version := range []string{"v2", "v3"} {
		response := httptest.NewRecorder()
		router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/"+version+"/wallets/"+wallet+"/portfolio?limit=2", nil))
		var body struct {
			Data struct {
				Summary   Summary    `json:"summary"`
				Positions []Position `json:"positions"`
				Items     []Position `json:"items"`
			} `json:"data"`
		}
		if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil || response.Code != http.StatusOK || !reflect.DeepEqual(body.Data.Summary, summary) {
			t.Fatal(response.Code, response.Body.String(), err)
		}
		positions := body.Data.Positions
		if version == "v2" {
			positions = body.Data.Items
		}
		if !reflect.DeepEqual(positions, expected.Positions) {
			t.Fatal(positions, expected.Positions)
		}
		missing := httptest.NewRecorder()
		router.ServeHTTP(missing, httptest.NewRequest(http.MethodGet, "/"+version+"/wallets/"+token+"/portfolio", nil))
		if version == "v3" {
			if missing.Code != http.StatusOK {
				t.Fatal(missing.Body.String())
			}
			continue
		}
		var failure struct {
			Code string `json:"code"`
		}
		if err := json.Unmarshal(missing.Body.Bytes(), &failure); err != nil || missing.Code != http.StatusNotFound || failure.Code != "NOT_FOUND" {
			t.Fatal(missing.Code, missing.Body.String(), err)
		}
	}
	if _, err := service.PublicPortfolio(ctx, token, "", 2, now); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatal(err)
	}
}

func TestPublicPortfolioCursorPastExpiry(t *testing.T) {
	ctx := context.Background()
	now := time.Now().UTC().Truncate(time.Second)
	repository := phase2Repository(t)
	summary := phase2Commit(t, repository, "public-pages", "1", 3)
	expected, err := repository.Page(ctx, wallet, summary.SnapshotID, -1, 3, now)
	if err != nil {
		t.Fatal(err)
	}
	expirePublicPortfolio(t, repository, summary, now)
	service := Service{Repository: repository, CursorKey: []byte(strings.Repeat("k", 32))}
	first, err := service.PublicPortfolio(ctx, wallet, "", 2, now)
	if err != nil || first.Page.Next == "" || len(first.Page.Positions) != 2 || !reflect.DeepEqual(first.Page.Summary, summary) {
		t.Fatal(first, err)
	}
	cursor, err := VerifyPortfolioCursor(service.CursorKey, first.Page.Next, wallet, now)
	if err != nil || cursor.Expires != now.Add(15*time.Minute).Unix() {
		t.Fatal(cursor, err)
	}
	phase2Commit(t, repository, "public-newer", "2", 1)
	second, err := service.PublicPortfolio(ctx, wallet, first.Page.Next, 2, now.Add(14*time.Minute))
	if err != nil || second.Page.Next != "" || !reflect.DeepEqual(second.Page.Summary, summary) || !reflect.DeepEqual(append(first.Page.Positions, second.Page.Positions...), expected.Positions) {
		t.Fatal(second, err)
	}
	for _, age := range []time.Duration{15 * time.Minute, 16 * time.Minute} {
		if _, err := service.PublicPortfolio(ctx, wallet, first.Page.Next, 2, now.Add(age)); !errors.Is(err, ErrRestart) {
			t.Fatal("expired public cursor", age, err)
		}
	}
}
